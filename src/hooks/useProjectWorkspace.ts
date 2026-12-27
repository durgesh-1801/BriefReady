import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AutosaveQueue } from '../utils/autosaveQueue.ts'
import {
  LocalStorageProjectRepository,
  PROJECTS_INDEX_KEY,
  projectStorageKey,
  RepositoryError,
  type CreateProjectInput,
  type ProjectPatch,
  type ProjectRepository,
  type RepositoryErrorCode,
} from '../utils/projectRepository.ts'
import type { ProjectRecord, ProjectSummary } from '../utils/projectRecord.ts'

export type SaveStatus =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved'; updatedAt: string; revision: number }
  | { kind: 'error'; message: string; code?: RepositoryErrorCode }
  | { kind: 'conflict'; message: string; currentRevision?: number }

export type CrossTabNotice =
  | { kind: 'updated'; message: string; revision: number }
  | { kind: 'deleted'; message: string }

export interface SaveNowOptions {
  allowQuarantinedOverwrite?: boolean
}

export interface CreateProjectOptions {
  /** Keeps the previously active project's draftRequest equal to this value before switching. */
  restorePreviousDraftRequest?: string
}

export interface UseProjectWorkspaceOptions {
  onSaveSucceeded?: (updated: ProjectRecord, savedPatch: ProjectPatch) => void
}

export interface UseProjectWorkspaceResult {
  repository: ProjectRepository
  projects: ProjectSummary[]
  corruptedCount: number
  listWarnings: string[]
  listError: string | null
  activeProject: ProjectRecord | null
  saveStatus: SaveStatus
  crossTabNotice: CrossTabNotice | null
  hasUnsavedChanges: boolean
  refreshList: () => Promise<void>
  createProject: (input: CreateProjectInput, options?: CreateProjectOptions) => Promise<ProjectRecord>
  openProject: (id: string) => Promise<ProjectRecord | null>
  renameProject: (id: string, name: string, expectedRevision: number) => Promise<ProjectRecord>
  deleteProject: (id: string) => Promise<void>
  scheduleAutosave: (patch: ProjectPatch) => void
  flushPendingSave: () => Promise<boolean>
  retrySave: () => Promise<boolean>
  saveNow: (
    projectId: string,
    revision: number,
    patch: ProjectPatch,
    options?: SaveNowOptions,
  ) => Promise<ProjectRecord | null>
  clearActiveProject: () => void
  dismissCrossTabNotice: () => void
  reloadActiveProject: () => Promise<ProjectRecord | null>
}

interface RepoScoped<T> {
  repo: ProjectRepository
  value: T
}

interface ListState {
  projects: ProjectSummary[]
  corruptedCount: number
  warnings: string[]
  error: string | null
}

const IDLE_SAVE_STATUS: SaveStatus = { kind: 'idle' }

const EMPTY_LIST: ListState = {
  projects: [],
  corruptedCount: 0,
  warnings: [],
  error: null,
}

const AUTOSAVE_DEBOUNCE_MS = 700

function toReadableError(error: unknown, fallback: string): string {
  if (error instanceof RepositoryError) return error.message
  if (error instanceof Error && error.message) return error.message
  return fallback
}

function toErrorCode(error: unknown): RepositoryErrorCode | undefined {
  return error instanceof RepositoryError ? error.code : undefined
}

export function useProjectWorkspace(
  customRepository?: ProjectRepository,
  options?: UseProjectWorkspaceOptions,
): UseProjectWorkspaceResult {
  const onSaveSucceeded = options?.onSaveSucceeded
  const repository = useMemo(
    () => customRepository ?? new LocalStorageProjectRepository(),
    [customRepository],
  )

  // Key every piece of workspace state to its owning repository instance so
  // switching users/repositories resets visible state immediately on the same render.
  const [listEntry, setListEntry] = useState<RepoScoped<ListState>>(() => ({ repo: repository, value: EMPTY_LIST }))
  const [activeEntry, setActiveEntry] = useState<RepoScoped<ProjectRecord | null>>(() => ({ repo: repository, value: null }))
  const [saveStatusEntry, setSaveStatusEntry] = useState<RepoScoped<SaveStatus>>(() => ({ repo: repository, value: { kind: 'idle' } }))
  const [crossTabEntry, setCrossTabEntry] = useState<RepoScoped<CrossTabNotice | null>>(() => ({ repo: repository, value: null }))
  const [dirtyEntry, setDirtyEntry] = useState<RepoScoped<boolean>>(() => ({ repo: repository, value: false }))

  const listState = listEntry.repo === repository ? listEntry.value : EMPTY_LIST
  const activeProject = activeEntry.repo === repository ? activeEntry.value : null
  const saveStatus: SaveStatus = saveStatusEntry.repo === repository ? saveStatusEntry.value : IDLE_SAVE_STATUS
  const crossTabNotice = crossTabEntry.repo === repository ? crossTabEntry.value : null
  const hasUnsavedChanges = dirtyEntry.repo === repository ? dirtyEntry.value : false

  const activeProjectRef = useRef<ProjectRecord | null>(null)
  const workspaceEpochRef = useRef(0)
  const lastAttemptedPatchRef = useRef<ProjectPatch | null>(null)
  const autosaveQueueRef = useRef<AutosaveQueue<ProjectPatch> | null>(null)

  const setActiveProjectSynced = useCallback((record: ProjectRecord | null, repo: ProjectRepository) => {
    activeProjectRef.current = record
    setActiveEntry({ repo, value: record })
  }, [])

  const setSaveStatusSynced = useCallback((status: SaveStatus, repo: ProjectRepository) => {
    setSaveStatusEntry({ repo, value: status })
  }, [])

  const setCrossTabSynced = useCallback((notice: CrossTabNotice | null, repo: ProjectRepository) => {
    setCrossTabEntry({ repo, value: notice })
  }, [])

  const setDirtySynced = useCallback((dirty: boolean, repo: ProjectRepository) => {
    setDirtyEntry({ repo, value: dirty })
  }, [])

  const refreshList = useCallback(async () => {
    const epoch = workspaceEpochRef.current
    const targetRepo = repository
    try {
      const result = await targetRepo.list()
      if (workspaceEpochRef.current !== epoch) return
      setListEntry({
        repo: targetRepo,
        value: {
          projects: result.projects,
          corruptedCount: result.corruptedCount,
          warnings: result.warnings,
          error: null,
        },
      })
    } catch (error) {
      if (workspaceEpochRef.current !== epoch) return
      setListEntry((prev) => ({
        repo: targetRepo,
        value: {
          ...(prev.repo === targetRepo ? prev.value : EMPTY_LIST),
          error: toReadableError(error, 'Could not load projects.'),
        },
      }))
    }
  }, [repository])

  const saveNow = useCallback(async (
    projectId: string,
    revision: number,
    patch: ProjectPatch,
    saveOptions?: SaveNowOptions,
  ): Promise<ProjectRecord | null> => {
    const epoch = workspaceEpochRef.current
    const targetRepo = repository
    lastAttemptedPatchRef.current = patch
    setSaveStatusSynced({ kind: 'saving' }, targetRepo)
    try {
      const updated = await targetRepo.update({
        id: projectId,
        expectedRevision: revision,
        patch,
        allowQuarantinedOverwrite: saveOptions?.allowQuarantinedOverwrite,
      })
      if (workspaceEpochRef.current !== epoch) return null
      if (activeProjectRef.current?.id === projectId) {
        setActiveProjectSynced(updated, targetRepo)
        setSaveStatusSynced({ kind: 'saved', updatedAt: updated.updatedAt, revision: updated.revision }, targetRepo)
        setCrossTabSynced(null, targetRepo)
      }
      onSaveSucceeded?.(updated, patch)
      await refreshList()
      return updated
    } catch (error) {
      if (workspaceEpochRef.current !== epoch) return null
      if (error instanceof RepositoryError && error.code === 'revision-conflict') {
        setSaveStatusSynced({
          kind: 'conflict',
          message: error.message,
          currentRevision: error.currentRevision,
        }, targetRepo)
      } else {
        setSaveStatusSynced({
          kind: 'error',
          message: toReadableError(error, 'Could not save project changes.'),
          code: toErrorCode(error),
        }, targetRepo)
      }
      return null
    }
  }, [onSaveSucceeded, refreshList, repository, setActiveProjectSynced, setCrossTabSynced, setSaveStatusSynced])

  const saveNowRef = useRef(saveNow)
  useEffect(() => {
    saveNowRef.current = saveNow
  }, [saveNow])

  // Recreate the AutosaveQueue whenever repository changes so pending writes from an
  // old repository/user can NEVER execute against a new repository.
  useEffect(() => {
    workspaceEpochRef.current += 1
    const myEpoch = workspaceEpochRef.current
    activeProjectRef.current = null
    lastAttemptedPatchRef.current = null

    const queue = new AutosaveQueue<ProjectPatch>({
      debounceMs: AUTOSAVE_DEBOUNCE_MS,
      execute: async (patch) => {
        if (workspaceEpochRef.current !== myEpoch) return false
        const current = activeProjectRef.current
        if (!current) return true
        const saved = await saveNowRef.current(current.id, current.revision, patch)
        if (workspaceEpochRef.current !== myEpoch) return false
        if (saved) {
          if (!queue.hasPendingPatch) setDirtySynced(false, repository)
          return true
        }
        return false
      },
    })
    autosaveQueueRef.current = queue

    let cancelled = false
    repository.list().then(
      (result) => {
        if (cancelled || workspaceEpochRef.current !== myEpoch) return
        setListEntry({
          repo: repository,
          value: {
            projects: result.projects,
            corruptedCount: result.corruptedCount,
            warnings: result.warnings,
            error: null,
          },
        })
      },
      (error) => {
        if (cancelled || workspaceEpochRef.current !== myEpoch) return
        setListEntry({
          repo: repository,
          value: {
            ...EMPTY_LIST,
            error: toReadableError(error, 'Could not load projects.'),
          },
        })
      },
    )

    return () => {
      cancelled = true
      queue.dispose()
      if (autosaveQueueRef.current === queue) autosaveQueueRef.current = null
    }
  }, [repository, setDirtySynced])

  const flushPendingSave = useCallback(async () => {
    const queue = autosaveQueueRef.current
    if (!queue) return true
    const ok = await queue.flush()
    if (ok && !queue.hasPendingPatch && !queue.hasFailedPatch) {
      setDirtySynced(false, repository)
    }
    return ok
  }, [repository, setDirtySynced])

  const retrySave = useCallback(async () => {
    const queue = autosaveQueueRef.current
    const current = activeProjectRef.current
    if (!current) return false
    if (queue && (queue.hasPendingPatch || queue.hasFailedPatch)) {
      const ok = await queue.retry()
      if (ok && !queue.hasPendingPatch && !queue.hasFailedPatch) {
        setDirtySynced(false, repository)
      }
      return ok
    }
    if (lastAttemptedPatchRef.current) {
      const saved = await saveNow(current.id, current.revision, lastAttemptedPatchRef.current)
      if (saved) {
        setDirtySynced(false, repository)
        return true
      }
    }
    return false
  }, [repository, saveNow, setDirtySynced])

  const scheduleAutosave = useCallback((patch: ProjectPatch) => {
    if (!activeProjectRef.current || !autosaveQueueRef.current) return
    lastAttemptedPatchRef.current = patch
    setDirtySynced(true, repository)
    setSaveStatusSynced({ kind: 'saving' }, repository)
    autosaveQueueRef.current.schedule(patch)
  }, [repository, setDirtySynced, setSaveStatusSynced])

  const createProject = useCallback(async (input: CreateProjectInput, createOptions?: CreateProjectOptions) => {
    const epoch = workspaceEpochRef.current
    const targetRepo = repository
    const previous = activeProjectRef.current
    if (previous) {
      if (createOptions?.restorePreviousDraftRequest !== undefined) {
        const preservedDraft = createOptions.restorePreviousDraftRequest
        autosaveQueueRef.current?.transformPending((pendingPatch) => ({
          ...pendingPatch,
          draftRequest: preservedDraft,
          ...(previous.originalRequest ? { originalRequest: previous.originalRequest } : {}),
        }))
      }
      const flushed = await flushPendingSave()
      if (!flushed) {
        throw new RepositoryError(
          'storage-unavailable',
          'Could not save pending changes to the current project. Retry saving or export a backup before creating another project.',
        )
      }
      // If an earlier autosave already persisted the edited draftRequest onto the
      // previous project, restore it cleanly without touching unrelated fields.
      const latest = activeProjectRef.current
      if (
        latest &&
        createOptions?.restorePreviousDraftRequest !== undefined &&
        latest.draftRequest !== createOptions.restorePreviousDraftRequest
      ) {
        const restored = await saveNow(latest.id, latest.revision, {
          draftRequest: createOptions.restorePreviousDraftRequest,
        })
        if (!restored) {
          throw new RepositoryError(
            'storage-unavailable',
            'Could not preserve the previous project draft before creating the new project.',
          )
        }
      }
    }
    const created = await targetRepo.create(input)
    if (workspaceEpochRef.current !== epoch) return created
    setActiveProjectSynced(created, targetRepo)
    setDirtySynced(false, targetRepo)
    setCrossTabSynced(null, targetRepo)
    setSaveStatusSynced({ kind: 'saved', updatedAt: created.updatedAt, revision: created.revision }, targetRepo)
    await refreshList()
    return created
  }, [flushPendingSave, refreshList, repository, saveNow, setActiveProjectSynced, setCrossTabSynced, setDirtySynced, setSaveStatusSynced])

  const openProject = useCallback(async (id: string) => {
    const epoch = workspaceEpochRef.current
    const targetRepo = repository
    if (activeProjectRef.current && activeProjectRef.current.id !== id) {
      const flushed = await flushPendingSave()
      if (!flushed) {
        throw new RepositoryError(
          'storage-unavailable',
          'Could not save pending changes to the current project. Retry saving or export a backup before opening another project.',
        )
      }
    }
    autosaveQueueRef.current?.cancel()
    lastAttemptedPatchRef.current = null
    const loaded = await targetRepo.getById(id)
    if (workspaceEpochRef.current !== epoch) return null
    setActiveProjectSynced(loaded, targetRepo)
    setDirtySynced(false, targetRepo)
    setCrossTabSynced(null, targetRepo)
    if (loaded) {
      setSaveStatusSynced({ kind: 'saved', updatedAt: loaded.updatedAt, revision: loaded.revision }, targetRepo)
    } else {
      setSaveStatusSynced({ kind: 'idle' }, targetRepo)
    }
    return loaded
  }, [flushPendingSave, repository, setActiveProjectSynced, setCrossTabSynced, setDirtySynced, setSaveStatusSynced])

  const renameProject = useCallback(async (id: string, name: string, expectedRevision: number) => {
    const epoch = workspaceEpochRef.current
    const targetRepo = repository
    const updated = await targetRepo.rename(id, name, expectedRevision)
    if (workspaceEpochRef.current !== epoch) return updated
    if (activeProjectRef.current?.id === id) {
      setActiveProjectSynced(updated, targetRepo)
      setSaveStatusSynced({ kind: 'saved', updatedAt: updated.updatedAt, revision: updated.revision }, targetRepo)
    }
    await refreshList()
    return updated
  }, [refreshList, repository, setActiveProjectSynced, setSaveStatusSynced])

  const deleteProject = useCallback(async (id: string) => {
    const epoch = workspaceEpochRef.current
    const targetRepo = repository
    // Delete remotely FIRST so a failed delete never wipes active in-memory edits.
    await targetRepo.remove(id)
    if (workspaceEpochRef.current !== epoch) return
    if (activeProjectRef.current?.id === id) {
      autosaveQueueRef.current?.cancel()
      lastAttemptedPatchRef.current = null
      setActiveProjectSynced(null, targetRepo)
      setDirtySynced(false, targetRepo)
      setCrossTabSynced(null, targetRepo)
      setSaveStatusSynced({ kind: 'idle' }, targetRepo)
    }
    await refreshList()
  }, [refreshList, repository, setActiveProjectSynced, setCrossTabSynced, setDirtySynced, setSaveStatusSynced])

  const clearActiveProject = useCallback(() => {
    autosaveQueueRef.current?.cancel()
    lastAttemptedPatchRef.current = null
    setActiveProjectSynced(null, repository)
    setDirtySynced(false, repository)
    setCrossTabSynced(null, repository)
    setSaveStatusSynced({ kind: 'idle' }, repository)
  }, [repository, setActiveProjectSynced, setCrossTabSynced, setDirtySynced, setSaveStatusSynced])

  const dismissCrossTabNotice = useCallback(() => {
    setCrossTabSynced(null, repository)
  }, [repository, setCrossTabSynced])

  const reloadActiveProject = useCallback(async () => {
    const epoch = workspaceEpochRef.current
    const targetRepo = repository
    const current = activeProjectRef.current
    if (!current) return null
    autosaveQueueRef.current?.cancel()
    lastAttemptedPatchRef.current = null
    const loaded = await targetRepo.getById(current.id)
    if (workspaceEpochRef.current !== epoch) return null
    setActiveProjectSynced(loaded, targetRepo)
    setDirtySynced(false, targetRepo)
    setCrossTabSynced(null, targetRepo)
    if (loaded) {
      setSaveStatusSynced({ kind: 'saved', updatedAt: loaded.updatedAt, revision: loaded.revision }, targetRepo)
    } else {
      setSaveStatusSynced({ kind: 'idle' }, targetRepo)
    }
    return loaded
  }, [repository, setActiveProjectSynced, setCrossTabSynced, setDirtySynced, setSaveStatusSynced])

  // Best-effort warning on tab close/refresh when unsaved edits exist.
  // Note: beforeunload cannot guarantee asynchronous persistence completes.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (hasUnsavedChanges || saveStatus.kind === 'saving' || saveStatus.kind === 'conflict' || saveStatus.kind === 'error') {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [hasUnsavedChanges, saveStatus.kind])

  // Cross-tab storage sync for local guest mode only (notify without silently overwriting).
  useEffect(() => {
    if (typeof window === 'undefined' || repository.mode !== 'local-guest') return
    const handleStorage = (event: StorageEvent) => {
      if (event.key === PROJECTS_INDEX_KEY) {
        void refreshList()
      }
      const current = activeProjectRef.current
      if (!current || event.key !== projectStorageKey(current.id)) return

      if (event.newValue === null) {
        setCrossTabSynced({
          kind: 'deleted',
          message: 'This project was deleted in another browser tab. Your current in-memory edits are preserved here—export as Markdown if needed.',
        }, repository)
        void refreshList()
        return
      }

      try {
        const parsed = JSON.parse(event.newValue) as { revision?: unknown }
        if (typeof parsed.revision === 'number' && parsed.revision > current.revision) {
          setCrossTabSynced({
            kind: 'updated',
            revision: parsed.revision,
            message: `This project was updated in another browser tab (revision ${parsed.revision}). Your current local state has not been overwritten.`,
          }, repository)
          if (hasUnsavedChanges) {
            setSaveStatusSynced({
              kind: 'conflict',
              message: `This project was updated in another tab (found revision ${parsed.revision}). Reload or export your local edits before saving.`,
              currentRevision: parsed.revision,
            }, repository)
          }
          void refreshList()
        }
      } catch {
        // Ignore malformed external writes; repository hydration reports corruption safely.
      }
    }
    window.addEventListener('storage', handleStorage)
    return () => window.removeEventListener('storage', handleStorage)
  }, [hasUnsavedChanges, refreshList, repository, setCrossTabSynced, setSaveStatusSynced])

  return {
    repository,
    projects: listState.projects,
    corruptedCount: listState.corruptedCount,
    listWarnings: listState.warnings,
    listError: listState.error,
    activeProject,
    saveStatus,
    crossTabNotice,
    hasUnsavedChanges,
    refreshList,
    createProject,
    openProject,
    renameProject,
    deleteProject,
    scheduleAutosave,
    flushPendingSave,
    retrySave,
    saveNow,
    clearActiveProject,
    dismissCrossTabNotice,
    reloadActiveProject,
  }
}
