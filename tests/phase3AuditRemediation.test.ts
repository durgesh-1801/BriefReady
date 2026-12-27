import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer, type ViteDevServer } from 'vite'
import { analyzeRequest } from '../src/engine/analyzeRequest.ts'
import {
  applyAuthEvent,
  AUTH_RECOVERY_SESSION_KEY,
  shouldApplyInitialSession,
  shouldRestoreRecoveryMode,
  type AuthLifecycleState,
  type RecoveryStorageLike,
} from '../src/utils/authLifecycle.ts'
import { validatePassword } from '../src/utils/authService.ts'
import { AutosaveQueue } from '../src/utils/autosaveQueue.ts'
import { migrateLocalProjectsToCloud } from '../src/utils/projectMigration.ts'
import { createMemoryStorage, LocalStorageProjectRepository, RepositoryError } from '../src/utils/projectRepository.ts'
import type { SupabaseEnvState } from '../src/utils/supabaseEnv.ts'
import {
  SupabaseProjectRepository,
  type SupabaseProjectRow,
  type SupabaseProjectsGateway,
} from '../src/utils/supabaseProjectRepository.ts'

function createMemorySessionStorage(): RecoveryStorageLike {
  const map = new Map<string, string>()
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value) },
    removeItem: (key) => { map.delete(key) },
  }
}

function createFakeGateway(getOwner: () => string) {
  const rows = new Map<string, SupabaseProjectRow>()
  let injectedError: { code?: string; status?: number; message: string } | null = null
  let updateCallCount = 0

  const gateway: SupabaseProjectsGateway = {
    async listRows() {
      if (injectedError) return { data: null, error: injectedError }
      const owner = getOwner()
      return {
        data: Array.from(rows.values()).filter((row) => row.owner_id === owner),
        error: null,
      }
    },
    async getRowById(id) {
      if (injectedError) return { data: null, error: injectedError }
      const row = rows.get(id)
      if (!row || row.owner_id !== getOwner()) return { data: null, error: null }
      return { data: structuredClone(row), error: null }
    },
    async getRevisionById(id) {
      const row = rows.get(id)
      if (!row || row.owner_id !== getOwner()) return { data: null, error: null }
      return { data: { revision: row.revision }, error: null }
    },
    async insertRow(input) {
      if (injectedError) return { data: null, error: injectedError }
      if (rows.has(input.id)) {
        return { data: null, error: { code: '23505', status: 409, message: 'duplicate key value violates unique constraint' } }
      }
      const now = '2026-12-27T12:00:00.000Z'
      const row: SupabaseProjectRow = {
        id: input.id,
        owner_id: getOwner(),
        name: input.name,
        schema_version: input.schema_version,
        revision: 1,
        project_data: structuredClone(input.project_data),
        created_at: now,
        updated_at: now,
      }
      rows.set(row.id, row)
      return { data: structuredClone(row), error: null }
    },
    async updateRowWithRevision(id, expectedRevision, fields) {
      updateCallCount += 1
      if (injectedError) return { data: null, error: injectedError }
      const row = rows.get(id)
      if (!row || row.owner_id !== getOwner() || row.revision !== expectedRevision) {
        return { data: null, error: null }
      }
      const updated: SupabaseProjectRow = {
        ...row,
        name: fields.name,
        schema_version: fields.schema_version,
        revision: fields.revision,
        project_data: structuredClone(fields.project_data),
        updated_at: '2026-12-27T12:05:00.000Z',
      }
      rows.set(id, updated)
      return { data: structuredClone(updated), error: null }
    },
    async deleteRow(id) {
      if (injectedError) return { data: null, error: injectedError }
      const row = rows.get(id)
      if (row && row.owner_id === getOwner()) rows.delete(id)
      return { data: null, error: null }
    },
  }

  return {
    rows,
    gateway,
    getUpdateCallCount: () => updateCallCount,
    setInjectedError: (err: { code?: string; status?: number; message: string } | null) => { injectedError = err },
  }
}

describe('Phase 3.1 security and reliability remediation', () => {
  describe('Workstream A: AutosaveQueue retry, flush semantics, and disposal', () => {
    it('retains a failed patch, makes flush() return false, and succeeds on explicit retry()', async () => {
      const saved: string[] = []
      let shouldFail = true
      const queue = new AutosaveQueue<string>({
        debounceMs: 10,
        execute: async (patch) => {
          if (shouldFail) return false
          saved.push(patch)
          return true
        },
      })

      queue.schedule('draft-v1')
      const firstFlush = await queue.flush()
      assert.equal(firstFlush, false)
      assert.equal(queue.hasFailedPatch, true)
      assert.equal(queue.isDirty, true)
      assert.equal(await queue.flush(), false)

      shouldFail = false
      const retried = await queue.retry()
      assert.equal(retried, true)
      assert.equal(queue.hasFailedPatch, false)
      assert.equal(queue.isDirty, false)
      assert.deepEqual(saved, ['draft-v1'])
    })

    it('replaces a failed patch when a newer edit is scheduled before retry', async () => {
      const saved: string[] = []
      let attempt = 0
      const queue = new AutosaveQueue<string>({
        debounceMs: 10,
        execute: async (patch) => {
          attempt += 1
          if (attempt === 1) return false
          saved.push(patch)
          return true
        },
      })

      queue.schedule('v1')
      assert.equal(await queue.flush(), false)
      assert.equal(queue.hasFailedPatch, true)

      queue.schedule('v2')
      assert.equal(queue.hasFailedPatch, false)
      assert.equal(await queue.flush(), true)
      assert.deepEqual(saved, ['v2'])
    })

    it('prevents pending writes from executing after dispose() (repository switch guard)', async () => {
      let called = false
      const queue = new AutosaveQueue<string>({
        debounceMs: 10,
        execute: async () => {
          called = true
          return true
        },
      })

      queue.schedule('stale-repo-write')
      queue.dispose()
      assert.equal(await queue.flush(), true)
      assert.equal(await queue.retry(), false)
      assert.equal(called, false)
    })
  })

  describe('Workstream B: Auth lifecycle ordering and recovery persistence', () => {
    it('prevents stale getSession() completion from overwriting a newer auth event', () => {
      assert.equal(shouldApplyInitialSession(false, false), true)
      assert.equal(shouldApplyInitialSession(false, true), false)
      assert.equal(shouldApplyInitialSession(true, false), false)
    })

    it('preserves recovery mode across SIGNED_IN/TOKEN_REFRESHED and refresh on /auth/reset-password', () => {
      const storage = createMemorySessionStorage()
      const user = { id: '11111111-1111-4111-8111-111111111111', email: 'alice@example.com' }
      const initial: AuthLifecycleState = { status: 'loading', user: null, isRecoveryMode: false, error: null }

      const recoveryState = applyAuthEvent(initial, { event: 'PASSWORD_RECOVERY', user }, storage)
      assert.equal(recoveryState.isRecoveryMode, true)
      assert.equal(storage.getItem(AUTH_RECOVERY_SESSION_KEY), '1')

      // Supabase may emit SIGNED_IN right after PASSWORD_RECOVERY.
      const signedInDuringRecovery = applyAuthEvent(recoveryState, { event: 'SIGNED_IN', user }, storage)
      assert.equal(signedInDuringRecovery.isRecoveryMode, true)

      const refreshed = applyAuthEvent(signedInDuringRecovery, { event: 'TOKEN_REFRESHED', user }, storage)
      assert.equal(refreshed.isRecoveryMode, true)

      // Refresh on /auth/reset-password keeps recovery mode only when user + flag + exact path match.
      assert.equal(shouldRestoreRecoveryMode(user, '/auth/reset-password', storage), true)
      assert.equal(shouldRestoreRecoveryMode(user, '/projects', storage), false)
      assert.equal(shouldRestoreRecoveryMode(null, '/auth/reset-password', storage), false)

      // SIGNED_OUT clears recovery flag.
      const signedOut = applyAuthEvent(refreshed, { event: 'SIGNED_OUT', user: null }, storage)
      assert.equal(signedOut.isRecoveryMode, false)
      assert.equal(storage.getItem(AUTH_RECOVERY_SESSION_KEY), null)
      assert.equal(shouldRestoreRecoveryMode(user, '/auth/reset-password', storage), false)
    })

    it('rejects whitespace-only passwords for sign-up and reset', () => {
      assert.equal(validatePassword('        ', { isSignUpOrReset: true }).valid, false)
      assert.equal(validatePassword('validPass1', { isSignUpOrReset: true }).valid, true)
    })
  })

  describe('Workstream C: SQL migration & RLS test script hardening', () => {
    it('hardens 001_phase3_projects.sql with originalRequest immutability, trigger execute revokes, and authenticated privilege revocations', () => {
      const sql = readFileSync(resolve('supabase/migrations/001_phase3_projects.sql'), 'utf8')
      assert.match(sql, /octet_length\(project_data::text\)\s*<=\s*524288/iu)
      assert.match(sql, /originalRequest is immutable once analyzed/iu)
      assert.match(sql, /revoke execute on function public\.enforce_project_invariants\(\) from public, anon, authenticated;/iu)
      assert.match(sql, /revoke execute on function public\.normalize_project_insert\(\) from public, anon, authenticated;/iu)
      const grantMatch = /grant select, insert, update, delete on table public\.projects to authenticated;/iu.exec(sql)
      const revokeMatch = /revoke truncate, references, trigger on table public\.projects from authenticated;/iu.exec(sql)
      assert.ok(grantMatch, 'Expected explicit authenticated CRUD grant')
      assert.ok(revokeMatch, 'Expected explicit authenticated TRUNCATE/REFERENCES/TRIGGER revoke')
      assert.ok(
        revokeMatch.index > grantMatch.index,
        'Privilege revoke must run after the authenticated CRUD grant',
      )
    })

    it('removes swallowing exception when others and covers anon/immutability/constraints in rls_projects_test.sql', () => {
      const testSql = readFileSync(resolve('supabase/tests/rls_projects_test.sql'), 'utf8')
      assert.doesNotMatch(testSql, /exception\s+when\s+others/iu)
      assert.match(testSql, /v_blocked\s*:=\s*false/iu)
      assert.match(testSql, /anon UPDATE denied/iu)
      assert.match(testSql, /anon DELETE denied/iu)
      assert.match(testSql, /owner_id immutability enforced/iu)
      assert.match(testSql, /project id immutability enforced/iu)
      assert.match(testSql, /created_at immutability enforced/iu)
      assert.match(testSql, /originalRequest immutability enforced \(overwrite\)/iu)
      assert.match(testSql, /originalRequest immutability enforced \(key removal\)/iu)
      assert.match(testSql, /skipped revision rejected/iu)
      assert.match(testSql, /schema_version constraint enforced/iu)
      assert.match(testSql, /project_data size constraint \(>512 KB\) enforced/iu)
    })
  })

  describe('Workstream D: Single-step migration, account-switch guard, and UUID collisions', () => {
    const aliceId = '11111111-1111-4111-8111-111111111111'
    const bobId = '22222222-2222-4222-8222-222222222222'

    it('inserts full validated record in ONE create() call without calling update()', async () => {
      const localRepo = new LocalStorageProjectRepository({ storage: createMemoryStorage() })
      const fake = createFakeGateway(() => aliceId)
      const cloudRepo = new SupabaseProjectRepository(fake.gateway, aliceId)

      const request = 'Build a 5-page marketing website with contact form.'
      const localProj = await localRepo.create({ name: 'Complete Brief', draftRequest: request })
      await localRepo.update({
        id: localProj.id,
        expectedRevision: localProj.revision,
        patch: { originalRequest: request, analysisResult: analyzeRequest(request) },
      })

      const summary = await migrateLocalProjectsToCloud([localProj.id], localRepo, cloudRepo, {
        expectedUserId: aliceId,
        getCurrentUserId: () => aliceId,
      })
      assert.equal(summary.migratedCount, 1)
      assert.equal(fake.getUpdateCallCount(), 0)
      const cloudRow = await cloudRepo.getById(localProj.id)
      assert.equal(cloudRow?.originalRequest, request)
      assert.ok(cloudRow?.analysisResult)
    })

    it('stops remaining items when the authenticated user switches mid-migration', async () => {
      const localRepo = new LocalStorageProjectRepository({ storage: createMemoryStorage() })
      const fake = createFakeGateway(() => aliceId)
      const cloudRepo = new SupabaseProjectRepository(fake.gateway, aliceId)

      const p1 = await localRepo.create({ name: 'First', draftRequest: 'Build a website.' })
      const p2 = await localRepo.create({ name: 'Second', draftRequest: 'Build a SaaS app.' })

      let calls = 0
      const summary = await migrateLocalProjectsToCloud([p1.id, p2.id], localRepo, cloudRepo, {
        expectedUserId: aliceId,
        getCurrentUserId: () => {
          calls += 1
          return calls === 1 ? aliceId : bobId
        },
      })

      assert.equal(summary.migratedCount, 1)
      assert.equal(summary.failedCount, 1)
      assert.match(summary.results[1]!.message, /account changed/iu)
      assert.ok(await localRepo.getById(p2.id))
    })

    it('distinguishes cross-user UUID collision (hidden by RLS) from own-account duplicate and retries with new ID', async () => {
      const localRepo = new LocalStorageProjectRepository({ storage: createMemoryStorage() })
      const p1 = await localRepo.create({ name: 'Colliding Project', draftRequest: 'Build a portal.' })

      // Bob owns the same UUID on the server; Alice cannot see it via getById().
      const fake = createFakeGateway(() => aliceId)
      fake.rows.set(p1.id, {
        id: p1.id,
        owner_id: bobId,
        name: 'Bob Secret Project',
        schema_version: 1,
        revision: 1,
        project_data: { originalRequest: 'Secret' },
        created_at: '2026-12-27T12:00:00.000Z',
        updated_at: '2026-12-27T12:00:00.000Z',
      })
      const aliceCloudRepo = new SupabaseProjectRepository(fake.gateway, aliceId)

      const firstAttempt = await migrateLocalProjectsToCloud([p1.id], localRepo, aliceCloudRepo)
      assert.equal(firstAttempt.collisionCount, 1)
      assert.equal(firstAttempt.skippedCount, 0)
      assert.equal(firstAttempt.results[0]!.status, 'uuid-collision')
      // Bob's row must remain completely untouched.
      assert.equal(fake.rows.get(p1.id)?.name, 'Bob Secret Project')

      const retryWithNewId = await migrateLocalProjectsToCloud([p1.id], localRepo, aliceCloudRepo, {
        generateNewIdOnCollision: true,
      })
      assert.equal(retryWithNewId.migratedCount, 1)
      assert.notEqual(retryWithNewId.results[0]!.cloudProjectId, p1.id)
      assert.equal(fake.rows.get(p1.id)?.name, 'Bob Secret Project')
      assert.ok(await localRepo.getById(p1.id))
    })
  })

  describe('Workstream E: Repository validation, quarantine guard, HTTP status mapping, and AuthPage env errors', () => {
    const aliceId = '11111111-1111-4111-8111-111111111111'
    let vite: ViteDevServer
    let AuthPage: ComponentType<{
      mode: 'sign-in' | 'sign-up' | 'reset-password'
      configured: boolean
      envState?: SupabaseEnvState
      isRecoveryMode: boolean
      isAuthenticated: boolean
      onSwitchMode: () => void
      onSignIn: () => Promise<{ ok: false; message: string }>
      onSignUp: () => Promise<{ ok: false; message: string }>
      onRequestReset: () => Promise<{ ok: false; message: string }>
      onUpdatePassword: () => Promise<{ ok: false; message: string }>
      onAuthenticated: () => void
      onContinueAsGuest: () => void
    }>

    before(async () => {
      vite = await createServer({ server: { middlewareMode: true }, logLevel: 'error' })
      const mod = await vite.ssrLoadModule('/src/pages/AuthPage.tsx')
      AuthPage = mod.AuthPage
    })

    after(async () => {
      await vite.close()
    })

    it('rejects malformed project IDs instead of silently generating replacements', async () => {
      const fake = createFakeGateway(() => aliceId)
      const cloudRepo = new SupabaseProjectRepository(fake.gateway, aliceId)
      await assert.rejects(
        () => cloudRepo.create({ id: 'not-a-valid-uuid', name: 'Bad ID' }),
        (err: unknown) => err instanceof RepositoryError && err.code === 'invalid-input',
      )

      const localRepo = new LocalStorageProjectRepository({ storage: createMemoryStorage() })
      await assert.rejects(
        () => localRepo.create({ id: 'not-a-valid-uuid', name: 'Bad ID' }),
        (err: unknown) => err instanceof RepositoryError && err.code === 'invalid-input',
      )
    })

    it('refuses silent overwrite of a cloud record containing quarantined evidence until explicitly acknowledged', async () => {
      const fake = createFakeGateway(() => aliceId)
      const request = 'Build a website with 5 pages.'
      const tampered = structuredClone(analyzeRequest(request))
      tampered.confirmedRequirements[0]!.evidence[0]!.quote = 'FORGED QUOTE'

      const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa09'
      fake.rows.set(id, {
        id,
        owner_id: aliceId,
        name: 'Tampered Cloud Row',
        schema_version: 1,
        revision: 1,
        created_at: '2026-12-27T12:00:00.000Z',
        updated_at: '2026-12-27T12:00:00.000Z',
        project_data: {
          originalRequest: request,
          draftRequest: request,
          analysisResult: tampered,
        },
      })

      const repo = new SupabaseProjectRepository(fake.gateway, aliceId)
      await assert.rejects(
        () => repo.update({ id, expectedRevision: 1, patch: { name: 'Renamed' } }),
        (err: unknown) => err instanceof RepositoryError && err.code === 'corrupted-record',
      )

      const cleaned = await repo.update({
        id,
        expectedRevision: 1,
        patch: { name: 'Cleaned' },
        allowQuarantinedOverwrite: true,
      })
      assert.equal(cleaned.name, 'Cleaned')
      assert.equal(cleaned.revision, 2)
    })

    it('maps HTTP 401/403 status codes and PGRST302/PGRST303 without relying solely on text', async () => {
      const fake = createFakeGateway(() => aliceId)
      const repo = new SupabaseProjectRepository(fake.gateway, aliceId)

      fake.setInjectedError({ status: 401, message: 'unauthorized request' })
      await assert.rejects(
        () => repo.list(),
        (err: unknown) => err instanceof RepositoryError && err.code === 'auth-expired',
      )

      fake.setInjectedError({ status: 403, message: 'forbidden' })
      await assert.rejects(
        () => repo.list(),
        (err: unknown) => err instanceof RepositoryError && err.code === 'unauthorized',
      )

      fake.setInjectedError({ code: 'PGRST303', message: 'token problem' })
      await assert.rejects(
        () => repo.list(),
        (err: unknown) => err instanceof RepositoryError && err.code === 'auth-expired',
      )
    })

    it('renders actionable validation issues on AuthPage when Supabase env config is invalid', () => {
      const html = renderToStaticMarkup(
        createElement(AuthPage, {
          mode: 'sign-in',
          configured: false,
          envState: {
            status: 'error',
            message: 'Supabase configuration is invalid. Cloud features are disabled and the workspace is running in local guest mode.',
            issues: ['VITE_SUPABASE_URL must use HTTPS (HTTP is only allowed for localhost development).'],
          },
          isRecoveryMode: false,
          isAuthenticated: false,
          onSwitchMode: () => {},
          onSignIn: async () => ({ ok: false, message: '' }),
          onSignUp: async () => ({ ok: false, message: '' }),
          onRequestReset: async () => ({ ok: false, message: '' }),
          onUpdatePassword: async () => ({ ok: false, message: '' }),
          onAuthenticated: () => {},
          onContinueAsGuest: () => {},
        }),
      )
      assert.match(html, /Supabase configuration is invalid/u)
      assert.match(html, /VITE_SUPABASE_URL must use HTTPS/u)
    })
  })
})
