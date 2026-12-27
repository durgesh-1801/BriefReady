import type { AnalysisContext } from '../engine/types.ts'
import {
  createProjectRecord,
  generateProjectId,
  hydrateProjectRecord,
  isValidProjectId,
  summarizeProjectRecord,
  validateProjectName,
  type ProjectRecord,
  type ProjectStorageMode,
  type ProjectSummary,
} from './projectRecord.ts'

export type RepositoryErrorCode =
  | 'not-found'
  | 'revision-conflict'
  | 'duplicate-project'
  | 'auth-expired'
  | 'unauthorized'
  | 'network-error'
  | 'storage-unavailable'
  | 'quota-exceeded'
  | 'corrupted-record'
  | 'unsupported-schema'
  | 'invalid-input'

export class RepositoryError extends Error {
  readonly code: RepositoryErrorCode
  readonly currentRevision?: number

  constructor(code: RepositoryErrorCode, message: string, currentRevision?: number) {
    super(message)
    this.name = 'RepositoryError'
    this.code = code
    this.currentRevision = currentRevision
  }
}

export interface CreateProjectInput {
  id?: string
  name: string
  draftRequest?: string
  analysisContext?: AnalysisContext
  /** Optional validated full project payload for single-step creation (e.g., migration). */
  initialData?: ProjectPatch
}

export type ProjectPatch = Partial<
  Pick<
    ProjectRecord,
    | 'name'
    | 'originalRequest'
    | 'draftRequest'
    | 'analysisContext'
    | 'analysisResult'
    | 'generatedBrief'
    | 'editableBrief'
    | 'checklist'
    | 'questionWorkspace'
    | 'clarifications'
  >
>

export interface UpdateProjectInput {
  id: string
  expectedRevision: number
  patch: ProjectPatch
  /** Explicitly acknowledge overwriting a record whose stored data had quarantined evidence. */
  allowQuarantinedOverwrite?: boolean
}

export interface ListProjectsResult {
  projects: ProjectSummary[]
  corruptedCount: number
  warnings: string[]
}

/**
 * Storage-agnostic async repository contract.
 * Implemented by LocalStorageProjectRepository for local guest mode (Phase 2)
 * and designed to be implemented by SupabaseProjectRepository in Phase 3
 * without changing React workflows.
 */
export interface ProjectRepository {
  readonly mode: ProjectStorageMode
  list(): Promise<ListProjectsResult>
  getById(id: string): Promise<ProjectRecord | null>
  create(input: CreateProjectInput): Promise<ProjectRecord>
  rename(id: string, name: string, expectedRevision: number): Promise<ProjectRecord>
  update(input: UpdateProjectInput): Promise<ProjectRecord>
  remove(id: string): Promise<void>
}

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export const PROJECTS_INDEX_KEY = 'briefready:v1:projects-index'
export const projectStorageKey = (id: string) => `briefready:v1:project:${id}`

export function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>()
  return {
    getItem(key) {
      return store.get(key) ?? null
    },
    setItem(key, value) {
      store.set(key, value)
    },
    removeItem(key) {
      store.delete(key)
    },
  }
}

function getDefaultBrowserStorage(): StorageLike | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null
    const probeKey = 'briefready:v1:probe'
    window.localStorage.setItem(probeKey, '1')
    window.localStorage.removeItem(probeKey)
    return window.localStorage
  } catch {
    return null
  }
}

function isQuotaError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const name = (error as { name?: unknown }).name
  const code = (error as { code?: unknown }).code
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    code === 22 ||
    code === 1014
  )
}

export interface LocalStorageRepositoryOptions {
  storage?: StorageLike | null
  now?: () => string
  idGenerator?: () => string
}

/**
 * Browser localStorage repository for local guest workspaces.
 *
 * Trade-off justification:
 * A typical BriefReady project record is ~15-60 KB (requests capped at 20 KB),
 * allowing ~80-300 guest projects inside the standard ~5 MB localStorage quota
 * with zero third-party dependencies, synchronous atomic per-key reads/writes
 * for cross-tab revision checks, and no IndexedDB version-upgrade hangs.
 * Cloud multi-user persistence will use Supabase PostgreSQL behind the same
 * ProjectRepository interface in Phase 3.
 *
 * NOTE: localStorage is NOT encrypted or secure cloud persistence.
 */
export class LocalStorageProjectRepository implements ProjectRepository {
  readonly mode: ProjectStorageMode = 'local-guest'
  private readonly storage: StorageLike | null
  private readonly now: () => string
  private readonly idGenerator: () => string

  constructor(options: LocalStorageRepositoryOptions = {}) {
    this.storage = options.storage === undefined ? getDefaultBrowserStorage() : options.storage
    this.now = options.now ?? (() => new Date().toISOString())
    this.idGenerator = options.idGenerator ?? generateProjectId
  }

  private requireStorage(): StorageLike {
    if (!this.storage) {
      throw new RepositoryError(
        'storage-unavailable',
        'Browser storage is unavailable (it may be disabled or blocked in this window). Changes will remain in memory only.',
      )
    }
    return this.storage
  }

  private readIndex(storage: StorageLike): { ids: string[]; warning?: string } {
    const raw = storage.getItem(PROJECTS_INDEX_KEY)
    if (!raw) return { ids: [] }
    try {
      const parsed: unknown = JSON.parse(raw)
      if (!Array.isArray(parsed)) {
        return { ids: [], warning: 'Project index was corrupted and reset safely.' }
      }
      const ids = Array.from(new Set(parsed.filter((entry): entry is string => isValidProjectId(entry))))
      return { ids }
    } catch {
      return { ids: [], warning: 'Project index could not be parsed and was reset safely.' }
    }
  }

  private writeIndex(storage: StorageLike, ids: readonly string[]): void {
    try {
      storage.setItem(PROJECTS_INDEX_KEY, JSON.stringify(Array.from(new Set(ids))))
    } catch (error) {
      if (isQuotaError(error)) {
        throw new RepositoryError(
          'quota-exceeded',
          'Browser storage quota is full. Delete unused local projects or export this workspace as Markdown.',
        )
      }
      throw new RepositoryError('storage-unavailable', 'Could not update the local project index.')
    }
  }

  private writeRecord(storage: StorageLike, record: ProjectRecord): void {
    try {
      storage.setItem(projectStorageKey(record.id), JSON.stringify(record))
    } catch (error) {
      if (isQuotaError(error)) {
        throw new RepositoryError(
          'quota-exceeded',
          'Browser storage quota is full. Delete unused local projects or export this workspace as Markdown.',
        )
      }
      throw new RepositoryError('storage-unavailable', 'Could not save the project to browser storage.')
    }
  }

  async list(): Promise<ListProjectsResult> {
    const storage = this.requireStorage()
    const index = this.readIndex(storage)
    const warnings: string[] = index.warning ? [index.warning] : []
    const projects: ProjectSummary[] = []
    let corruptedCount = 0

    for (const id of index.ids) {
      const raw = storage.getItem(projectStorageKey(id))
      if (!raw) {
        corruptedCount += 1
        warnings.push(`Missing stored payload for project ${id}.`)
        continue
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch {
        corruptedCount += 1
        warnings.push(`Project ${id} contains unreadable JSON data.`)
        continue
      }
      const hydrated = hydrateProjectRecord(parsed, { forceLocalGuest: true })
      if (!hydrated.ok) {
        corruptedCount += 1
        warnings.push(`Project ${id}: ${hydrated.message}`)
        continue
      }
      if (hydrated.warnings.length > 0) {
        warnings.push(`${hydrated.record.name}: ${hydrated.warnings.join(' ')}`)
      }
      projects.push(summarizeProjectRecord(hydrated.record))
    }

    projects.sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
    return { projects, corruptedCount, warnings }
  }

  async getById(id: string): Promise<ProjectRecord | null> {
    if (!isValidProjectId(id)) {
      throw new RepositoryError('invalid-input', 'Project ID is not a valid UUID.')
    }
    const storage = this.requireStorage()
    const raw = storage.getItem(projectStorageKey(id))
    if (raw === null) return null

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new RepositoryError('corrupted-record', 'Stored project data is corrupted and cannot be parsed.')
    }

    const hydrated = hydrateProjectRecord(parsed, { forceLocalGuest: true })
    if (!hydrated.ok) {
      throw new RepositoryError(hydrated.code, hydrated.message)
    }
    return hydrated.record
  }

  async create(input: CreateProjectInput): Promise<ProjectRecord> {
    if (input.id !== undefined && !isValidProjectId(input.id)) {
      throw new RepositoryError('invalid-input', 'Project ID is not a valid UUID.')
    }
    const nameCheck = validateProjectName(input.name)
    if (!nameCheck.valid) {
      throw new RepositoryError('invalid-input', nameCheck.message)
    }
    const storage = this.requireStorage()
    const baseRecord = createProjectRecord({
      id: input.id ?? this.idGenerator(),
      name: nameCheck.name,
      draftRequest: input.draftRequest,
      analysisContext: input.analysisContext,
      now: this.now(),
    })
    let record = baseRecord
    if (input.initialData) {
      const merged: ProjectRecord = {
        ...baseRecord,
        ...input.initialData,
        name: nameCheck.name,
        id: baseRecord.id,
        storageMode: 'local-guest',
        ownerId: null,
        revision: 1,
      }
      const hydrated = hydrateProjectRecord(merged, { forceLocalGuest: true })
      if (!hydrated.ok) throw new RepositoryError(hydrated.code, hydrated.message)
      record = hydrated.record
    }

    const index = this.readIndex(storage)
    this.writeRecord(storage, record)
    try {
      this.writeIndex(storage, [record.id, ...index.ids])
    } catch (indexError) {
      try {
        storage.removeItem(projectStorageKey(record.id))
      } catch {
        // Preserve the original quota/storage error even when rollback fails.
      }
      throw indexError
    }
    return record
  }

  async rename(id: string, name: string, expectedRevision: number): Promise<ProjectRecord> {
    const nameCheck = validateProjectName(name)
    if (!nameCheck.valid) {
      throw new RepositoryError('invalid-input', nameCheck.message)
    }
    return this.update({
      id,
      expectedRevision,
      patch: { name: nameCheck.name },
    })
  }

  async update(input: UpdateProjectInput): Promise<ProjectRecord> {
    const storage = this.requireStorage()
    const existing = await this.getById(input.id)
    if (!existing) {
      throw new RepositoryError('not-found', 'Project was not found. It may have been deleted in another tab.')
    }
    if (existing.revision !== input.expectedRevision) {
      throw new RepositoryError(
        'revision-conflict',
        `This project was updated elsewhere (expected revision ${input.expectedRevision}, found ${existing.revision}). Reload the latest version before saving.`,
        existing.revision,
      )
    }

    let nextName = existing.name
    if (input.patch.name !== undefined) {
      const nameCheck = validateProjectName(input.patch.name)
      if (!nameCheck.valid) {
        throw new RepositoryError('invalid-input', nameCheck.message)
      }
      nextName = nameCheck.name
    }

    const candidate: ProjectRecord = {
      ...existing,
      ...input.patch,
      name: nextName,
      storageMode: 'local-guest',
      ownerId: null,
      revision: existing.revision + 1,
      updatedAt: this.now(),
    }

    const hydrated = hydrateProjectRecord(candidate, { forceLocalGuest: true })
    if (!hydrated.ok) {
      throw new RepositoryError(hydrated.code, hydrated.message)
    }

    this.writeRecord(storage, hydrated.record)
    return hydrated.record
  }

  async remove(id: string): Promise<void> {
    if (!isValidProjectId(id)) {
      throw new RepositoryError('invalid-input', 'Project ID is not a valid UUID.')
    }
    const storage = this.requireStorage()
    const index = this.readIndex(storage)
    storage.removeItem(projectStorageKey(id))
    this.writeIndex(storage, index.ids.filter((entry) => entry !== id))
  }
}
