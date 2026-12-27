import type { AnalysisContext } from '../engine/types.ts'
import type { ProjectRecord } from './projectRecord.ts'
import type { CreateProjectInput, ProjectPatch } from './projectRepository.ts'

/**
 * Determines whether running analysis must create a separate project instead of
 * updating the currently active project.
 *
 * Original client requests are immutable once analyzed (enforced both locally and
 * by the PostgreSQL trigger in 001_phase3_projects.sql). Changing the request text
 * inside an already-analyzed project therefore starts a fresh project.
 */
export function shouldCreateNewProjectOnReanalysis(
  activeProject: Pick<ProjectRecord, 'originalRequest'> | null,
  nextOriginalRequest: string,
): boolean {
  if (!activeProject) return true
  if (activeProject.originalRequest.trim().length === 0) return false
  return activeProject.originalRequest !== nextOriginalRequest
}

export interface PersistAnalysisResultInput {
  activeProject: Pick<ProjectRecord, 'id' | 'revision' | 'originalRequest'> | null
  originalRequest: string
  projectName: string
  analysisContext: AnalysisContext
  patch: ProjectPatch
  createProject: (
    input: CreateProjectInput,
    options?: { restorePreviousDraftRequest?: string },
  ) => Promise<ProjectRecord>
  saveNow: (projectId: string, revision: number, patch: ProjectPatch) => Promise<ProjectRecord | null>
}

export interface PersistAnalysisResultOutput {
  project: ProjectRecord | null
  targetProjectId: string
  createdNewProject: boolean
}

/**
 * Persists a completed analysis atomically:
 * - Creates a new project with full `initialData` in ONE call (never an empty shell)
 *   when there is no active project OR when `originalRequest` changed on an analyzed project.
 * - Updates the existing project only when `originalRequest` is unchanged or previously empty.
 */
export async function persistAnalysisResult(
  input: PersistAnalysisResultInput,
): Promise<PersistAnalysisResultOutput> {
  const mustCreateNew = shouldCreateNewProjectOnReanalysis(input.activeProject, input.originalRequest)

  if (mustCreateNew || !input.activeProject) {
    const createOptions = input.activeProject
      ? { restorePreviousDraftRequest: input.activeProject.originalRequest }
      : undefined
    const created = await input.createProject(
      {
        name: input.projectName,
        draftRequest: input.originalRequest,
        analysisContext: input.analysisContext,
        initialData: input.patch,
      },
      createOptions,
    )
    return {
      project: created,
      targetProjectId: created.id,
      createdNewProject: true,
    }
  }

  const saved = await input.saveNow(
    input.activeProject.id,
    input.activeProject.revision,
    input.patch,
  )
  return {
    project: saved,
    targetProjectId: saved ? saved.id : input.activeProject.id,
    createdNewProject: false,
  }
}

export type ClearSafetyDecision = 'cleared' | 'confirm-discard'

/**
 * Flushes pending edits before clearing an active workspace.
 * Always requires confirmation during a revision conflict (even when the autosave
 * queue is empty), and whenever flushing fails without `forceDiscard`.
 */
export async function resolveClearWorkspaceDecision(input: {
  hasActiveProject: boolean
  hasUnsavedChanges: boolean
  hasConflict?: boolean
  forceDiscard: boolean
  flushPendingSave: () => Promise<boolean>
}): Promise<ClearSafetyDecision> {
  if (!input.hasActiveProject) return 'cleared'
  if (input.hasConflict && !input.forceDiscard) return 'confirm-discard'
  if (input.hasUnsavedChanges && !input.forceDiscard) {
    const flushed = await input.flushPendingSave()
    if (!flushed) return 'confirm-discard'
  }
  return 'cleared'
}

/**
 * Ensures any pending save completes BEFORE refreshing the project list so
 * `/projects` never displays stale metadata or races with an in-flight write.
 */
export async function navigateToProjectsSequentially(input: {
  hasActiveProject: boolean
  flushPendingSave: () => Promise<boolean>
  refreshList: () => Promise<void>
}): Promise<boolean> {
  let flushed = true
  if (input.hasActiveProject) {
    flushed = await input.flushPendingSave()
  }
  await input.refreshList()
  return flushed
}
