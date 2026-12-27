import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { analyzeRequest } from '../src/engine/analyzeRequest.ts'
import { AutosaveQueue, computePatchSignature } from '../src/utils/autosaveQueue.ts'
import { createEditableBrief, createGeneratedBrief } from '../src/utils/briefDocument.ts'
import { createDeliverablesChecklist } from '../src/utils/deliverablesChecklist.ts'
import { hydrateProjectRecord, MAX_BRIEF_CONTENT_LENGTH, PROJECT_SCHEMA_VERSION } from '../src/utils/projectRecord.ts'
import {
  LocalStorageProjectRepository,
  projectStorageKey,
  RepositoryError,
  type StorageLike,
} from '../src/utils/projectRepository.ts'
import { createQuestionWorkspace } from '../src/utils/questionWorkspace.ts'
import { parseRoute } from '../src/utils/router.ts'
import { initialWorkspaceState, stateToProjectPatch, workspaceReducer } from '../src/utils/workspaceState.ts'

describe('Phase 2.1 audit remediation regressions', () => {
  describe('critical evidence integrity and bounded validation', () => {
    it('quarantines forged confirmed brief entries with empty evidence and tampered evidence', () => {
      const request = 'Build a website with 5 pages.'
      const res = analyzeRequest(request)
      const gen = createGeneratedBrief(res)
      const edit = createEditableBrief(gen)
      const section = edit.sections.find((s) => s.id === 'scope-deliverables')!
      // Tamper existing confirmed entry quote.
      section.entries[0]!.evidence[0]!.quote = 'TAMPERED QUOTE'
      // Inject forged confirmed engine entry with zero evidence.
      section.entries.push({
        id: 'forged-1',
        text: 'Client promised unlimited free changes forever',
        status: 'confirmed',
        evidence: [],
        origin: 'engine',
      })
      // Inject forged unclear entry with zero evidence.
      const openSection = edit.sections.find((s) => s.id === 'open-decisions')!
      openSection.entries.push({
        id: 'unclear-forged-1',
        text: 'Forged unclear item',
        status: 'to-be-confirmed',
        evidence: [],
        origin: 'engine',
      })
      // Inject fake evidence onto a missing entry.
      openSection.entries.push({
        id: 'missing-budget',
        text: 'Budget missing with fake quote',
        status: 'to-be-confirmed',
        evidence: [{ quote: 'website', start: 8, end: 15, sourceReference: 'segment-1' }],
        origin: 'engine',
      })

      const hydrated = hydrateProjectRecord({
        schemaVersion: PROJECT_SCHEMA_VERSION,
        id: '00000000-0000-4000-8000-000000000501',
        name: 'Brief Integrity',
        createdAt: '2026-12-27T10:00:00.000Z',
        updatedAt: '2026-12-27T10:00:00.000Z',
        revision: 1,
        originalRequest: request,
        draftRequest: request,
        analysisResult: res,
        generatedBrief: gen,
        editableBrief: edit,
        clarifications: [],
      })

      assert.equal(hydrated.ok, true)
      if (!hydrated.ok) return
      const scope = hydrated.record.editableBrief!.sections.find((s) => s.id === 'scope-deliverables')!
      assert.ok(!scope.entries.some((e) => e.id === 'forged-1'))
      assert.ok(!scope.entries.some((e) => e.evidence.length === 0 && e.status === 'confirmed'))
      const open = hydrated.record.editableBrief!.sections.find((s) => s.id === 'open-decisions')!
      assert.ok(!open.entries.some((e) => e.id === 'unclear-forged-1'))
      assert.ok(!open.entries.some((e) => e.id === 'missing-budget' && e.evidence.length > 0))
      assert.ok(hydrated.record.quarantinedEvidenceCount >= 4)
    })

    it('drops analysis-origin confirmed/unclear checklist items when evidence is tampered while preserving user items', () => {
      const request = 'Build a website with 5 pages.'
      const res = analyzeRequest(request)
      const checklist = createDeliverablesChecklist(res)
      const confirmed = checklist.items.find((i) => i.origin === 'analysis' && i.status === 'confirmed')!
      confirmed.evidence[0]!.quote = 'TAMPERED CHECKLIST'
      checklist.items.push({
        id: 'user-checklist-1',
        description: 'Send welcome email',
        status: 'confirmed',
        completed: false,
        note: 'Internal task',
        evidence: [],
        origin: 'user',
        statusSource: 'user',
      })

      const hydrated = hydrateProjectRecord({
        schemaVersion: PROJECT_SCHEMA_VERSION,
        id: '00000000-0000-4000-8000-000000000502',
        name: 'Checklist Integrity',
        createdAt: '2026-12-27T10:00:00.000Z',
        updatedAt: '2026-12-27T10:00:00.000Z',
        revision: 1,
        originalRequest: request,
        draftRequest: request,
        analysisResult: res,
        checklist,
        questionWorkspace: createQuestionWorkspace(res.questions),
      })

      assert.equal(hydrated.ok, true)
      if (!hydrated.ok) return
      assert.ok(!hydrated.record.checklist!.items.some((i) => i.id === confirmed.id))
      assert.ok(hydrated.record.checklist!.items.some((i) => i.id === 'user-checklist-1' && i.origin === 'user'))
    })

    it('drops potentially-conflicting decisions reduced below two valid evidence spans and validates segments/candidates', () => {
      const request = 'Build a website with 5 pages. The website should have 7 pages.'
      const res = analyzeRequest(request)
      const tampered = structuredClone(res)
      const conflict = tampered.checklistDecisions.find((d) => d.status === 'potentially-conflicting')!
      conflict.evidence[1]!.quote = 'TAMPERED SECOND SPAN'
      tampered.segments.push({ id: 'bad-seg', text: 'WRONG', start: 0, end: 5, index: 99 })
      tampered.candidates.push({
        id: 'bad-cand',
        category: 'feature',
        statement: 'Fake feature',
        segmentId: 'segment-1',
        evidence: { quote: 'Fake feature', start: 0, end: 12, sourceReference: 'segment-1' },
      })

      const hydrated = hydrateProjectRecord({
        schemaVersion: PROJECT_SCHEMA_VERSION,
        id: '00000000-0000-4000-8000-000000000503',
        name: 'Conflict Integrity',
        createdAt: '2026-12-27T10:00:00.000Z',
        updatedAt: '2026-12-27T10:00:00.000Z',
        revision: 1,
        originalRequest: request,
        draftRequest: request,
        analysisResult: tampered,
      })

      assert.equal(hydrated.ok, true)
      if (!hydrated.ok) return
      assert.ok(!hydrated.record.analysisResult!.checklistDecisions.some((d) => d.status === 'potentially-conflicting'))
      assert.ok(!hydrated.record.analysisResult!.segments.some((s) => s.id === 'bad-seg'))
      assert.ok(!hydrated.record.analysisResult!.candidates.some((c) => c.id === 'bad-cand'))
    })

    it('rejects oversized editableBrief content and non-ISO timestamps', () => {
      const res = analyzeRequest('Build a website.')
      const oversized = hydrateProjectRecord({
        schemaVersion: PROJECT_SCHEMA_VERSION,
        id: '00000000-0000-4000-8000-000000000504',
        name: 'Too Big',
        createdAt: '2026-12-27T10:00:00.000Z',
        updatedAt: '2026-12-27T10:00:00.000Z',
        revision: 1,
        originalRequest: 'Build a website.',
        draftRequest: 'Build a website.',
        analysisResult: res,
        editableBrief: {
          title: 'Valid title',
          sections: [{
            id: 'overview',
            heading: 'Overview',
            content: 'X'.repeat(MAX_BRIEF_CONTENT_LENGTH + 1),
            entries: [],
          }],
          userNotes: [],
        },
      })
      assert.equal(oversized.ok, false)

      for (const badTs of ['2026', 'Jan 1, 2026', 'not-a-timestamp']) {
        const badDate = hydrateProjectRecord({
          schemaVersion: PROJECT_SCHEMA_VERSION,
          id: '00000000-0000-4000-8000-000000000505',
          name: 'Bad Date',
          createdAt: badTs,
          updatedAt: '2026-12-27T10:00:00.000Z',
          revision: 1,
        })
        assert.equal(badDate.ok, false, `Expected ${badTs} to be rejected`)
      }
    })
  })

  describe('autosave queue, rollback, routing, and patch signatures', () => {
    it('serializes slow in-flight saves without dropping a second pending patch', async () => {
      const saved: string[] = []
      let maxConcurrent = 0
      let active = 0
      let releaseFirst!: () => void

      const queue = new AutosaveQueue<string>({
        debounceMs: 5,
        execute: async (patch) => {
          active += 1
          maxConcurrent = Math.max(maxConcurrent, active)
          if (patch === 'patch-1') {
            await new Promise<void>((resolve) => { releaseFirst = resolve })
          }
          saved.push(patch)
          active -= 1
          return true
        },
      })

      queue.schedule('patch-1')
      const flushFirst = queue.flush()
      // Queue a second patch while patch-1 is STILL in flight.
      queue.schedule('patch-2')
      assert.equal(queue.isDirty, true)
      assert.equal(queue.isWriting, true)

      releaseFirst()
      await flushFirst
      await queue.flush()

      assert.equal(maxConcurrent, 1)
      assert.deepStrictEqual(saved, ['patch-1', 'patch-2'])
      assert.equal(queue.isDirty, false)
    })

    it('keeps dirty state and stops draining when a write fails', async () => {
      const attempts: string[] = []
      const queue = new AutosaveQueue<string>({
        debounceMs: 5,
        execute: async (patch) => {
          attempts.push(patch)
          return false
        },
      })

      queue.schedule('failing-patch')
      const ok = await queue.flush()
      assert.equal(ok, false)
      assert.deepStrictEqual(attempts, ['failing-patch'])
    })

    it('produces identical patch signatures on page navigation (zero spurious saves)', () => {
      const s1 = workspaceReducer(initialWorkspaceState, {
        type: 'analysis-succeeded',
        result: analyzeRequest('Build a website.'),
      })
      const s2 = workspaceReducer(s1, { type: 'navigate', page: 'brief' })
      const s3 = workspaceReducer(s2, { type: 'analysis-failed', message: 'UI error only' })

      assert.equal(
        computePatchSignature(stateToProjectPatch(s1)),
        computePatchSignature(stateToProjectPatch(s2)),
      )
      assert.equal(
        computePatchSignature(stateToProjectPatch(s2)),
        computePatchSignature(stateToProjectPatch(s3)),
      )

      const edited = workspaceReducer(s2, { type: 'brief-title-edited', title: 'Changed Title' })
      assert.notEqual(
        computePatchSignature(stateToProjectPatch(s2)),
        computePatchSignature(stateToProjectPatch(edited)),
      )
    })

    it('rolls back project key on index quota failure and preserves original error even if removeItem fails', async () => {
      const data = new Map<string, string>()
      const id1 = '00000000-0000-4000-8000-000000000601'
      const rollbackStorage: StorageLike = {
        getItem: (k) => data.get(k) ?? null,
        setItem: (k, v) => {
          if (k.includes('projects-index')) {
            const err = new Error('Quota full')
            err.name = 'QuotaExceededError'
            throw err
          }
          data.set(k, v)
        },
        removeItem: (k) => { data.delete(k) },
      }
      const repo1 = new LocalStorageProjectRepository({ storage: rollbackStorage, idGenerator: () => id1 })
      await assert.rejects(
        () => repo1.create({ name: 'Rollback Test' }),
        (err: unknown) => err instanceof RepositoryError && err.code === 'quota-exceeded',
      )
      assert.equal(data.has(projectStorageKey(id1)), false)

      const id2 = '00000000-0000-4000-8000-000000000602'
      const brokenRollbackStorage: StorageLike = {
        ...rollbackStorage,
        removeItem: () => { throw new Error('removeItem boom') },
      }
      const repo2 = new LocalStorageProjectRepository({ storage: brokenRollbackStorage, idGenerator: () => id2 })
      await assert.rejects(
        () => repo2.create({ name: 'Broken Rollback' }),
        (err: unknown) => err instanceof RepositoryError && err.code === 'quota-exceeded',
      )
    })

    it('rejects non-UUID route IDs strictly in parseRoute', () => {
      assert.equal(parseRoute('/projects/not-a-uuid/review').name, 'not-found')
      assert.equal(parseRoute('/projects/abc-123/brief').name, 'not-found')
      assert.equal(parseRoute('/projects/local/review').name, 'project-review')
      assert.equal(parseRoute('/projects/00000000-0000-4000-8000-000000000001/brief').name, 'project-brief')
    })
  })
})
