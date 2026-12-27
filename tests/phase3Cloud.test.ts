import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { after, before, describe, it } from 'node:test'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer, type ViteDevServer } from 'vite'
import { analyzeRequest } from '../src/engine/analyzeRequest.ts'
import { mapAuthError, validateEmail, validatePassword } from '../src/utils/authService.ts'
import { migrateLocalProjectsToCloud } from '../src/utils/projectMigration.ts'
import { createMemoryStorage, LocalStorageProjectRepository, RepositoryError } from '../src/utils/projectRepository.ts'
import { formatRoutePath, parseRoute } from '../src/utils/router.ts'
import {
  SupabaseProjectRepository,
  type SupabaseProjectRow,
  type SupabaseProjectsGateway,
} from '../src/utils/supabaseProjectRepository.ts'
import { initialWorkspaceState, stateToProjectPatch, workspaceReducer } from '../src/utils/workspaceState.ts'
import type { AuthMode } from '../src/pages/AuthPage.tsx'

/**
 * In-memory multi-user fake gateway simulating PostgREST + owner-scoped RLS
 * ONLY for frontend adapter unit testing. Real PostgreSQL RLS must still be
 * verified against a live Supabase database using supabase/tests/rls_projects_test.sql.
 */
function createFakeSupabaseGateway(currentUserId: () => string, rows = new Map<string, SupabaseProjectRow>()) {
  let injectError: { code?: string; status?: number; message: string } | null = null
  let throwError: Error | null = null
  let raceBeforeUpdate: (() => void) | null = null

  const gateway: SupabaseProjectsGateway = {
    async listRows() {
      if (throwError) throw throwError
      if (injectError) return { data: null, error: injectError }
      const uid = currentUserId()
      const owned = [...rows.values()].filter((r) => r.owner_id === uid)
      return { data: owned.map((r) => structuredClone(r)), error: null }
    },
    async getRowById(id) {
      if (throwError) throw throwError
      if (injectError) return { data: null, error: injectError }
      const row = rows.get(id)
      if (!row || row.owner_id !== currentUserId()) return { data: null, error: null }
      return { data: structuredClone(row), error: null }
    },
    async getRevisionById(id) {
      if (throwError) throw throwError
      if (injectError) return { data: null, error: injectError }
      const row = rows.get(id)
      if (!row || row.owner_id !== currentUserId()) return { data: null, error: null }
      return { data: { revision: row.revision }, error: null }
    },
    async insertRow(row) {
      if (throwError) throw throwError
      if (injectError) return { data: null, error: injectError }
      if (row.owner_id !== currentUserId()) {
        return { data: null, error: { code: '42501', status: 403, message: 'new row violates row-level security policy' } }
      }
      if (rows.has(row.id)) {
        return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } }
      }
      const now = '2026-12-27T12:00:00.000Z'
      const saved: SupabaseProjectRow = {
        ...row,
        revision: 1,
        created_at: now,
        updated_at: now,
      }
      rows.set(saved.id, structuredClone(saved))
      return { data: structuredClone(saved), error: null }
    },
    async updateRowWithRevision(id, expectedRevision, fields) {
      if (throwError) throw throwError
      if (injectError) return { data: null, error: injectError }
      if (raceBeforeUpdate) {
        const fn = raceBeforeUpdate
        raceBeforeUpdate = null
        fn()
      }
      const existing = rows.get(id)
      if (!existing || existing.owner_id !== currentUserId()) return { data: null, error: null }
      if (existing.revision !== expectedRevision) return { data: null, error: null }
      const updated: SupabaseProjectRow = {
        ...existing,
        name: fields.name,
        schema_version: fields.schema_version,
        revision: fields.revision,
        project_data: structuredClone(fields.project_data),
        updated_at: '2026-12-27T12:05:00.000Z',
      }
      rows.set(id, structuredClone(updated))
      return { data: structuredClone(updated), error: null }
    },
    async deleteRow(id) {
      if (throwError) throw throwError
      if (injectError) return { data: null, error: injectError }
      const existing = rows.get(id)
      if (existing && existing.owner_id === currentUserId()) rows.delete(id)
      return { data: null, error: null }
    },
  }

  return {
    gateway,
    rows,
    setInjectedError: (err: typeof injectError) => { injectError = err },
    setThrownError: (err: Error | null) => { throwError = err },
    setRaceBeforeUpdate: (fn: (() => void) | null) => { raceBeforeUpdate = fn },
  }
}

describe('Phase 3: Supabase auth, remote persistence, and guest-to-cloud migration', () => {
  describe('auth validation and safe error mapping', () => {
    it('validates email format and password rules', () => {
      assert.equal(validateEmail('Rohan@Studio.IN').valid, true)
      assert.equal(validateEmail('not-an-email').valid, false)
      assert.equal(validateEmail('  ').valid, false)

      assert.equal(validatePassword('short', { isSignUpOrReset: true }).valid, false)
      assert.equal(validatePassword('StrongPass1!', { isSignUpOrReset: true }).valid, true)
      assert.equal(validatePassword('short', { isSignUpOrReset: false }).valid, true)
      assert.equal(validatePassword('').valid, false)
    })

    it('maps Supabase auth errors to safe user-facing messages', () => {
      assert.equal(mapAuthError({ message: 'Invalid login credentials' }).code, 'invalid-credentials')
      assert.equal(mapAuthError({ message: 'Too many requests' }).code, 'rate-limited')
      assert.equal(mapAuthError({ message: 'Failed to fetch' }).code, 'network-error')
      assert.match(mapAuthError({ message: 'Email not confirmed' }).message, /Confirm your email/iu)
    })
  })

  describe('SupabaseProjectRepository adapter behavior', () => {
    const aliceId = '11111111-1111-4111-8111-111111111111'
    const bobId = '22222222-2222-4222-8222-222222222222'

    it('performs CRUD, enforces optimistic revision checks, and isolates owners in the fake gateway', async () => {
      let currentUser = aliceId
      const fake = createFakeSupabaseGateway(() => currentUser)
      const aliceRepo = new SupabaseProjectRepository(fake.gateway, aliceId)
      const bobRepo = new SupabaseProjectRepository(fake.gateway, bobId)

      const created = await aliceRepo.create({ name: 'Alice Cloud Brief' })
      assert.equal(created.storageMode, 'cloud')
      assert.equal(created.ownerId, aliceId)
      assert.equal(created.revision, 1)

      const analysis = analyzeRequest('Build a website with 5 pages.')
      const state = workspaceReducer(initialWorkspaceState, { type: 'analysis-succeeded', result: analysis })
      const updated = await aliceRepo.update({
        id: created.id,
        expectedRevision: created.revision,
        patch: stateToProjectPatch(state),
      })
      assert.equal(updated.revision, 2)

      // Bob cannot see, update, or delete Alice's project.
      currentUser = bobId
      assert.equal((await bobRepo.list()).projects.length, 0)
      assert.equal(await bobRepo.getById(created.id), null)
      await assert.rejects(
        () => bobRepo.rename(created.id, 'Hacked', updated.revision),
        (err: unknown) => err instanceof RepositoryError && err.code === 'not-found',
      )

      // Simulate mid-write race for Alice.
      currentUser = aliceId
      fake.setRaceBeforeUpdate(() => {
        const row = fake.rows.get(created.id)!
        row.revision = 5
      })
      await assert.rejects(
        () => aliceRepo.rename(created.id, 'Stale Write', updated.revision),
        (err: unknown) => err instanceof RepositoryError && err.code === 'revision-conflict' && err.currentRevision === 5,
      )
    })

    it('never trusts owner_id in project_data JSON and quarantines tampered evidence on hydration', async () => {
      const fake = createFakeSupabaseGateway(() => aliceId)
      const repo = new SupabaseProjectRepository(fake.gateway, aliceId)
      const request = 'Build a website with 5 pages.'
      const res = analyzeRequest(request)
      const tampered = structuredClone(res)
      tampered.confirmedRequirements[0]!.evidence[0]!.quote = 'FORGED CLOUD QUOTE'

      const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01'
      fake.rows.set(id, {
        id,
        owner_id: aliceId,
        name: 'Tampered Row',
        schema_version: 1,
        revision: 1,
        created_at: '2026-12-27T12:00:00.000Z',
        updated_at: '2026-12-27T12:00:00.000Z',
        project_data: {
          ownerId: bobId,
          storageMode: 'local-guest',
          originalRequest: request,
          draftRequest: request,
          analysisResult: tampered,
        },
      })

      const loaded = await repo.getById(id)
      assert.ok(loaded)
      assert.equal(loaded.ownerId, aliceId)
      assert.equal(loaded.storageMode, 'cloud')
      assert.ok(loaded.quarantinedEvidenceCount >= 1)
      assert.ok(!loaded.analysisResult!.confirmedRequirements.some((r) =>
        r.evidence.some((e) => e.quote === 'FORGED CLOUD QUOTE'),
      ))
    })

    it('maps expired sessions, RLS errors, and network failures safely', async () => {
      const fake = createFakeSupabaseGateway(() => aliceId)
      const repo = new SupabaseProjectRepository(fake.gateway, aliceId)

      fake.setInjectedError({ code: 'PGRST301', status: 401, message: 'JWT expired' })
      await assert.rejects(
        () => repo.list(),
        (err: unknown) => err instanceof RepositoryError && err.code === 'auth-expired',
      )

      fake.setInjectedError({ code: '42501', status: 403, message: 'row-level security policy violation' })
      await assert.rejects(
        () => repo.list(),
        (err: unknown) => err instanceof RepositoryError && err.code === 'unauthorized',
      )

      fake.setInjectedError(null)
      fake.setThrownError(new TypeError('Failed to fetch'))
      await assert.rejects(
        () => repo.list(),
        (err: unknown) => err instanceof RepositoryError && err.code === 'network-error',
      )
    })
  })

  describe('explicit guest-to-cloud migration', () => {
    it('migrates selected projects preserving IDs, skips duplicates, and never deletes local copies', async () => {
      const aliceId = '11111111-1111-4111-8111-111111111111'
      const localStorage = createMemoryStorage()
      const localRepo = new LocalStorageProjectRepository({ storage: localStorage })
      const fake = createFakeSupabaseGateway(() => aliceId)
      const cloudRepo = new SupabaseProjectRepository(fake.gateway, aliceId)

      const proj1 = await localRepo.create({ name: 'Local One', draftRequest: 'Build a website.' })
      const proj2 = await localRepo.create({ name: 'Local Two', draftRequest: 'Build a mobile app.' })
      // Pre-create proj2 in cloud to test duplicate skip.
      await cloudRepo.create({ id: proj2.id, name: 'Already in Cloud' })

      const summary = await migrateLocalProjectsToCloud([proj1.id, proj2.id], localRepo, cloudRepo)
      assert.equal(summary.migratedCount, 1)
      assert.equal(summary.skippedCount, 1)
      assert.equal(summary.failedCount, 0)

      // Cloud has proj1 with identical UUID and did not overwrite proj2.
      const cloud1 = await cloudRepo.getById(proj1.id)
      const cloud2 = await cloudRepo.getById(proj2.id)
      assert.equal(cloud1?.name, 'Local One')
      assert.equal(cloud2?.name, 'Already in Cloud')

      // Local guest copies remain untouched.
      assert.equal((await localRepo.list()).projects.length, 2)
      assert.ok(await localRepo.getById(proj1.id))
      assert.ok(await localRepo.getById(proj2.id))
    })

    it('uses single-step create and leaves no cloud shell row when migration fails', async () => {
      const aliceId = '11111111-1111-4111-8111-111111111111'
      const localStorage = createMemoryStorage()
      const localRepo = new LocalStorageProjectRepository({ storage: localStorage })
      const fake = createFakeSupabaseGateway(() => aliceId)
      const baseCloudRepo = new SupabaseProjectRepository(fake.gateway, aliceId)

      let updateCalls = 0
      const failingCreateRepo: typeof baseCloudRepo = Object.assign(
        Object.create(Object.getPrototypeOf(baseCloudRepo)),
        baseCloudRepo,
        {
          create: async () => {
            throw new RepositoryError('network-error', 'Upload interrupted')
          },
          update: async () => {
            updateCalls += 1
            throw new Error('update() must not be called during single-step migration')
          },
        },
      )

      const proj = await localRepo.create({ name: 'Single-Step Candidate', draftRequest: 'Build a landing page.' })
      const summary = await migrateLocalProjectsToCloud([proj.id], localRepo, failingCreateRepo)

      assert.equal(updateCalls, 0)
      assert.equal(summary.migratedCount, 0)
      assert.equal(summary.failedCount, 1)
      assert.equal(await baseCloudRepo.getById(proj.id), null)
      assert.ok(await localRepo.getById(proj.id))
    })
  })

  describe('auth routes, SSR rendering, and SQL migration invariants', () => {
    let vite: ViteDevServer
    let AuthPage: ComponentType<{
      mode: AuthMode
      configured: boolean
      isRecoveryMode: boolean
      isAuthenticated: boolean
      onSwitchMode: (mode: AuthMode) => void
      onSignIn: () => Promise<{ ok: false; message: string }>
      onSignUp: () => Promise<{ ok: false; message: string }>
      onRequestReset: () => Promise<{ ok: false; message: string }>
      onUpdatePassword: () => Promise<{ ok: false; message: string }>
      onAuthenticated: () => void
      onContinueAsGuest: () => void
    }>

    before(async () => {
      vite = await createServer({
        configFile: 'vite.config.ts',
        server: { middlewareMode: true },
        appType: 'custom',
        logLevel: 'error',
      })
      const mod = await vite.ssrLoadModule('/src/pages/AuthPage.tsx') as { AuthPage: typeof AuthPage }
      AuthPage = mod.AuthPage
    })

    after(async () => {
      await vite?.close()
    })

    it('parses and formats auth routes cleanly', () => {
      assert.deepStrictEqual(parseRoute('/auth/sign-in'), { name: 'sign-in' })
      assert.deepStrictEqual(parseRoute('/auth/sign-up'), { name: 'sign-up' })
      assert.deepStrictEqual(parseRoute('/auth/reset-password'), { name: 'reset-password' })
      assert.equal(formatRoutePath({ name: 'sign-in' }), '/auth/sign-in')
      assert.equal(formatRoutePath({ name: 'sign-up' }), '/auth/sign-up')
      assert.equal(formatRoutePath({ name: 'reset-password' }), '/auth/reset-password')
    })

    it('renders unconfigured fallback and email/password auth forms', () => {
      const baseProps = {
        isRecoveryMode: false,
        isAuthenticated: false,
        onSwitchMode: () => undefined,
        onSignIn: async () => ({ ok: false as const, message: '' }),
        onSignUp: async () => ({ ok: false as const, message: '' }),
        onRequestReset: async () => ({ ok: false as const, message: '' }),
        onUpdatePassword: async () => ({ ok: false as const, message: '' }),
        onAuthenticated: () => undefined,
        onContinueAsGuest: () => undefined,
      }
      const unconfigured = renderToStaticMarkup(createElement(AuthPage, { ...baseProps, mode: 'sign-in', configured: false }))
      assert.match(unconfigured, /Supabase is not configured/u)

      const signIn = renderToStaticMarkup(createElement(AuthPage, { ...baseProps, mode: 'sign-in', configured: true }))
      assert.match(signIn, /Email address/u)
      assert.match(signIn, /Password/u)
      assert.match(signIn, /Forgot password\?/u)

      const signUp = renderToStaticMarkup(createElement(AuthPage, { ...baseProps, mode: 'sign-up', configured: true }))
      assert.match(signUp, /Confirm password/u)
    })

    it('enforces RLS, owner immutability, no anon access, and excludes Phase 4 tables in SQL migration', async () => {
      const sql = await readFile(new URL('../supabase/migrations/001_phase3_projects.sql', import.meta.url), 'utf8')
      assert.match(sql, /enable row level security/iu)
      assert.match(sql, /force row level security/iu)
      assert.match(sql, /revoke all on table public\.projects from public, anon/iu)
      assert.match(sql, /projects_select_own/u)
      assert.match(sql, /projects_insert_own/u)
      assert.match(sql, /projects_update_own/u)
      assert.match(sql, /projects_delete_own/u)
      assert.match(sql, /auth\.uid\(\) = owner_id/u)
      assert.match(sql, /owner_id cannot be reassigned/iu)
      assert.doesNotMatch(sql, /create table[^;]*share_links/iu)
      assert.doesNotMatch(sql, /create table[^;]*comments/iu)
    })
  })
})
