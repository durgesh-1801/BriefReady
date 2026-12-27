import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer, type ViteDevServer } from 'vite'
import { analyzeRequest } from '../src/engine/analyzeRequest.ts'
import { validateEvidence } from '../src/engine/evidenceValidator.ts'
import { hydrateProjectRecord, PROJECT_SCHEMA_VERSION, summarizeProjectRecord, type ProjectSummary } from '../src/utils/projectRecord.ts'
import {
  createMemoryStorage,
  LocalStorageProjectRepository,
  RepositoryError,
  type StorageLike,
} from '../src/utils/projectRepository.ts'
import { formatRoutePath, parseRoute, workspacePageToRoute } from '../src/utils/router.ts'
import { initialWorkspaceState, stateToProjectPatch, workspaceReducer } from '../src/utils/workspaceState.ts'

function createSequentialClock(startIso = '2026-12-27T10:00:00.000Z') {
  let ms = Date.parse(startIso)
  return () => {
    const value = new Date(ms).toISOString()
    ms += 60_000
    return value
  }
}

function createSequentialIds() {
  let counter = 1
  return () => `00000000-0000-4000-8000-${String(counter++).padStart(12, '0')}`
}

interface ProjectsPageProps {
  projects: readonly ProjectSummary[]
  corruptedCount: number
  warnings: readonly string[]
  loadError: string | null
  activeProjectId: string | null
  onCreateProject: (name: string) => Promise<void>
  onOpenProject: (id: string, view: 'review' | 'brief') => void
  onRenameProject: (id: string, name: string, expectedRevision: number) => Promise<void>
  onDeleteProject: (id: string) => Promise<void>
  onStartNewAnalysis: () => void
}

describe('Phase 2: persistent project workspaces', () => {
  describe('ProjectRepository CRUD, ordering, and round-trip serialization', () => {
    it('supports create, getById, update, rename, list ordering, and remove', async () => {
      const storage = createMemoryStorage()
      const repo = new LocalStorageProjectRepository({
        storage,
        now: createSequentialClock(),
        idGenerator: createSequentialIds(),
      })

      const first = await repo.create({ name: 'Alpha Website' })
      const second = await repo.create({ name: 'Beta Store' })
      assert.equal(first.revision, 1)
      assert.equal(first.storageMode, 'local-guest')
      assert.equal(first.ownerId, null)

      const request = 'Build a website with 5 pages and Razorpay checkout. Budget is ₹12 lakhs.'
      const result = analyzeRequest(request, { domainProfile: 'ecommerce', currencyHint: 'INR' })
      const q = result.questions[0]!
      const resultWithClar = analyzeRequest(request, {
        domainProfile: 'ecommerce',
        currencyHint: 'INR',
        clarifications: [{
          questionId: q.id,
          answer: 'Client confirmed 7-day refund window.',
          author: 'Rohan',
          timestamp: '2026-12-27T11:00:00.000Z',
        }],
      })

      let state = workspaceReducer(initialWorkspaceState, { type: 'analysis-succeeded', result: resultWithClar })
      state = workspaceReducer(state, { type: 'brief-title-edited', title: 'Alpha Revised Brief' })
      state = workspaceReducer(state, { type: 'brief-note-added', text: 'Check Razorpay sandbox keys' })
      state = workspaceReducer(state, { type: 'checklist-item-toggled', itemId: state.checklist!.items[0]!.id })

      const saved = await repo.update({
        id: first.id,
        expectedRevision: first.revision,
        patch: stateToProjectPatch(state),
      })
      assert.equal(saved.revision, 2)
      assert.equal(saved.editableBrief?.title, 'Alpha Revised Brief')
      assert.equal(saved.editableBrief?.userNotes[0]?.text, 'Check Razorpay sandbox keys')
      assert.equal(saved.checklist?.items[0]?.completed, true)
      assert.equal(saved.clarifications.length, 1)
      assert.equal(saved.clarifications[0]?.author, 'Rohan')

      const renamed = await repo.rename(first.id, 'Alpha E-commerce', saved.revision)
      assert.equal(renamed.name, 'Alpha E-commerce')
      assert.equal(renamed.revision, 3)

      // Most recently updated comes first.
      const listed = await repo.list()
      assert.equal(listed.corruptedCount, 0)
      assert.deepStrictEqual(listed.projects.map((p) => p.id), [first.id, second.id])

      // Simulate browser refresh: instantiate a fresh repository over the same storage.
      const reloadedRepo = new LocalStorageProjectRepository({ storage })
      const loaded = await reloadedRepo.getById(first.id)
      assert.ok(loaded)
      assert.equal(loaded.name, 'Alpha E-commerce')
      assert.equal(loaded.revision, 3)
      assert.equal(loaded.originalRequest, request)
      assert.equal(loaded.clarifications[0]?.answer, 'Client confirmed 7-day refund window.')
      assert.ok(!loaded.analysisResult!.confirmedRequirements.some((req) => req.description.includes('7-day refund')))

      const hydratedState = workspaceReducer(initialWorkspaceState, { type: 'project-loaded', record: loaded, page: 'brief' })
      assert.equal(hydratedState.page, 'brief')
      assert.equal(hydratedState.editableBrief?.title, 'Alpha Revised Brief')
      assert.equal(hydratedState.checklist?.items[0]?.completed, true)
      assert.equal(hydratedState.clarifications.length, 1)
      assert.equal(hydratedState.analysisStale, false)

      await repo.remove(second.id)
      assert.equal(await repo.getById(second.id), null)
      assert.equal((await repo.list()).projects.length, 1)
    })

    it('detects revision conflicts on concurrent updates and refuses silent overwrites', async () => {
      const storage = createMemoryStorage()
      const repo = new LocalStorageProjectRepository({
        storage,
        now: createSequentialClock(),
        idGenerator: createSequentialIds(),
      })

      const project = await repo.create({ name: 'Shared Tab Test' })
      const updatedTabA = await repo.rename(project.id, 'Tab A Rename', project.revision)
      assert.equal(updatedTabA.revision, 2)

      await assert.rejects(
        () => repo.rename(project.id, 'Tab B Stale Rename', 1),
        (error: unknown) => {
          assert.ok(error instanceof RepositoryError)
          assert.equal(error.code, 'revision-conflict')
          assert.equal(error.currentRevision, 2)
          return true
        },
      )

      const latest = await repo.getById(project.id)
      assert.equal(latest?.name, 'Tab A Rename')
    })

    it('handles unavailable storage and quota-exceeded errors gracefully', async () => {
      const unavailableRepo = new LocalStorageProjectRepository({ storage: null })
      await assert.rejects(
        () => unavailableRepo.list(),
        (error: unknown) => error instanceof RepositoryError && error.code === 'storage-unavailable',
      )

      const fullStorage: StorageLike = {
        getItem: () => null,
        setItem: () => {
          const err = new Error('Quota exceeded')
          err.name = 'QuotaExceededError'
          throw err
        },
        removeItem: () => undefined,
      }
      const quotaRepo = new LocalStorageProjectRepository({ storage: fullStorage, idGenerator: createSequentialIds() })
      await assert.rejects(
        () => quotaRepo.create({ name: 'Too Large' }),
        (error: unknown) => error instanceof RepositoryError && error.code === 'quota-exceeded',
      )
    })
  })

  describe('schema versioning, migration, corruption, and evidence tampering', () => {
    it('migrates legacy v0 records to v1 and rejects unsupported newer schema versions', () => {
      const legacyV0 = {
        id: '00000000-0000-4000-8000-000000000099',
        name: 'Legacy Project',
        createdAt: '2026-12-20T10:00:00.000Z',
        updatedAt: '2026-12-20T11:00:00.000Z',
        originalRequest: 'Build a website.',
        analysisResult: analyzeRequest('Build a website.'),
        storageMode: 'cloud',
        ownerId: 'spoofed-admin',
      }
      const migrated = hydrateProjectRecord(legacyV0, { forceLocalGuest: true })
      assert.equal(migrated.ok, true)
      if (migrated.ok) {
        assert.equal(migrated.migrated, true)
        assert.equal(migrated.record.schemaVersion, PROJECT_SCHEMA_VERSION)
        assert.equal(migrated.record.storageMode, 'local-guest')
        assert.equal(migrated.record.ownerId, null)
        assert.equal(migrated.record.revision, 1)
      }

      const future = hydrateProjectRecord({ ...legacyV0, schemaVersion: 99 })
      assert.equal(future.ok, false)
      if (!future.ok) assert.equal(future.code, 'unsupported-schema')
    })

    it('quarantines tampered evidence quotes during hydration and never promotes forged claims', () => {
      const storage = createMemoryStorage()
      const repo = new LocalStorageProjectRepository({
        storage,
        now: createSequentialClock(),
        idGenerator: createSequentialIds(),
      })

      const request = 'Build a website with 5 pages.'
      const analysisResult = analyzeRequest(request)
      const tampered = structuredClone(analysisResult)
      // Tamper with a confirmed requirement quote so it no longer matches originalRequest.
      tampered.confirmedRequirements[0]!.evidence[0]!.quote = 'FABRICATED QUOTE'

      const rawId = '00000000-0000-4000-8000-000000000077'
      storage.setItem(
        `briefready:v1:project:${rawId}`,
        JSON.stringify({
          schemaVersion: PROJECT_SCHEMA_VERSION,
          id: rawId,
          name: 'Tampered Test',
          storageMode: 'cloud',
          ownerId: 'evil-owner',
          createdAt: '2026-12-27T10:00:00.000Z',
          updatedAt: '2026-12-27T10:00:00.000Z',
          revision: 1,
          originalRequest: request,
          draftRequest: request,
          analysisContext: {},
          analysisResult: tampered,
          clarifications: [],
        }),
      )

      return repo.getById(rawId).then((loaded) => {
        assert.ok(loaded)
        assert.ok(loaded.quarantinedEvidenceCount >= 1)
        assert.equal(loaded.storageMode, 'local-guest')
        assert.equal(loaded.ownerId, null)
        assert.ok(!loaded.analysisResult!.confirmedRequirements.some((r) =>
          r.evidence.some((e) => e.quote === 'FABRICATED QUOTE'),
        ))
        for (const req of [...loaded.analysisResult!.confirmedRequirements, ...loaded.analysisResult!.unclearRequirements]) {
          for (const ev of req.evidence) {
            assert.equal(validateEvidence(ev, loaded.originalRequest).valid, true)
          }
        }
      })
    })

    it('reports corrupted JSON records safely in list() without breaking valid projects', async () => {
      const storage = createMemoryStorage()
      const ids = createSequentialIds()
      const repo = new LocalStorageProjectRepository({ storage, now: createSequentialClock(), idGenerator: ids })

      const valid = await repo.create({ name: 'Valid Project' })
      const badId = '00000000-0000-4000-8000-000000000088'
      storage.setItem('briefready:v1:projects-index', JSON.stringify([valid.id, badId]))
      storage.setItem(`briefready:v1:project:${badId}`, '{broken json')

      const listed = await repo.list()
      assert.equal(listed.projects.length, 1)
      assert.equal(listed.projects[0]?.id, valid.id)
      assert.equal(listed.corruptedCount, 1)
      assert.ok(listed.warnings.some((w) => /unreadable JSON/iu.test(w)))

      await assert.rejects(
        () => repo.getById(badId),
        (error: unknown) => error instanceof RepositoryError && error.code === 'corrupted-record',
      )
    })
  })

  describe('routing compatibility and ProjectsPage SSR rendering', () => {
    let vite: ViteDevServer
    let ProjectsPage: ComponentType<ProjectsPageProps>

    before(async () => {
      vite = await createServer({
        configFile: 'vite.config.ts',
        server: { middlewareMode: true },
        appType: 'custom',
        logLevel: 'error',
      })
      const mod = await vite.ssrLoadModule('/src/pages/ProjectsPage.tsx') as { ProjectsPage: ComponentType<ProjectsPageProps> }
      ProjectsPage = mod.ProjectsPage
    })

    after(async () => {
      await vite?.close()
    })

    it('parses and formats persisted project UUID routes cleanly', () => {
      const id = '00000000-0000-4000-8000-000000000042'
      const reviewPath = formatRoutePath(workspacePageToRoute('review', id))
      const briefPath = formatRoutePath(workspacePageToRoute('brief', id))
      assert.equal(reviewPath, `/projects/${id}/review`)
      assert.equal(briefPath, `/projects/${id}/brief`)
      assert.deepStrictEqual(parseRoute(reviewPath), { name: 'project-review', projectId: id })
      assert.deepStrictEqual(parseRoute(briefPath), { name: 'project-brief', projectId: id })
      assert.deepStrictEqual(parseRoute('/projects'), { name: 'projects' })
    })

    it('renders empty and populated local guest project states with honest security notice', () => {
      const emptyMarkup = renderToStaticMarkup(createElement(ProjectsPage, {
        projects: [],
        corruptedCount: 0,
        warnings: [],
        loadError: null,
        activeProjectId: null,
        onCreateProject: async () => undefined,
        onOpenProject: () => undefined,
        onRenameProject: async () => undefined,
        onDeleteProject: async () => undefined,
        onStartNewAnalysis: () => undefined,
      }))
      assert.match(emptyMarkup, /No local projects yet/u)
      assert.match(emptyMarkup, /not<\/strong> encrypted or secure cloud persistence/u)

      const record = {
        ...hydrateProjectRecord({
          schemaVersion: PROJECT_SCHEMA_VERSION,
          id: '00000000-0000-4000-8000-000000000055',
          name: 'Jaipur Craft Co.',
          createdAt: '2026-12-27T10:00:00.000Z',
          updatedAt: '2026-12-27T11:00:00.000Z',
          revision: 3,
          originalRequest: 'Build an online store.',
          draftRequest: 'Build an online store.',
          analysisContext: {},
          analysisResult: analyzeRequest('Build an online store.'),
          clarifications: [],
        }).record!,
        quarantinedEvidenceCount: 2,
      }
      const populatedMarkup = renderToStaticMarkup(createElement(ProjectsPage, {
        projects: [summarizeProjectRecord(record)],
        corruptedCount: 1,
        warnings: ['Sample corruption notice'],
        loadError: null,
        activeProjectId: record.id,
        onCreateProject: async () => undefined,
        onOpenProject: () => undefined,
        onRenameProject: async () => undefined,
        onDeleteProject: async () => undefined,
        onStartNewAnalysis: () => undefined,
      }))
      assert.match(populatedMarkup, /Jaipur Craft Co\./u)
      assert.match(populatedMarkup, /Local guest/u)
      assert.match(populatedMarkup, /rev 3/u)
      assert.match(populatedMarkup, /2 invalid evidence quarantined/u)
      assert.match(populatedMarkup, /Sample corruption notice/u)
    })
  })
})
