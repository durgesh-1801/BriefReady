import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { AppShell } from './components/AppShell.tsx'
import { Button } from './components/Button.tsx'
import { PlaceholderPanel } from './components/PlaceholderPanel.tsx'
import { useAuth } from './hooks/useAuth.ts'
import { useProjectWorkspace } from './hooks/useProjectWorkspace.ts'
import {
  hasGuestSessionFlag,
  resolveRootEntryView,
  setGuestSessionFlag,
} from './utils/authLifecycle.ts'
import { AnalysisReviewPage } from './pages/AnalysisReviewPage.tsx'
import { AuthPage } from './pages/AuthPage.tsx'
import { GeneratedBriefPage } from './pages/GeneratedBriefPage.tsx'
import { NewAnalysisPage } from './pages/NewAnalysisPage.tsx'
import { ProjectsPage } from './pages/ProjectsPage.tsx'
import { AnalysisRunner, validateClientRequest } from './utils/analysisRunner.ts'
import { computePatchSignature } from './utils/autosaveQueue.ts'
import { migrateLocalProjectsToCloud } from './utils/projectMigration.ts'
import { deriveDefaultProjectName, isValidProjectId, type ProjectSummary } from './utils/projectRecord.ts'
import { LocalStorageProjectRepository, type ProjectRepository } from './utils/projectRepository.ts'
import {
  downloadMarkdownFile,
  formatAllWorkspaceMarkdown,
} from './utils/workspaceExport.ts'
import {
  formatRoutePath,
  LOCAL_PROJECT_ID,
  navigateToPath,
  readBrowserRoute,
  routeToWorkspacePage,
  subscribeToPopState,
  workspacePageToRoute,
  type AppRoute,
  type WorkspacePage,
} from './utils/router.ts'
import { supabaseClient, supabaseEnvState } from './utils/supabaseClient.ts'
import { createSupabaseProjectRepository } from './utils/supabaseProjectRepository.ts'
import {
  navigateToProjectsSequentially,
  persistAnalysisResult,
  resolveClearWorkspaceDecision,
} from './utils/workspaceActions.ts'
import { initialWorkspaceState, stateToProjectPatch, workspaceReducer } from './utils/workspaceState.ts'

function sectionLabelForRoute(route: AppRoute): string | undefined {
  switch (route.name) {
    case 'projects': return 'Projects'
    case 'share': return 'Shared brief'
    case 'sign-in': return 'Sign in'
    case 'sign-up': return 'Create account'
    case 'reset-password': return 'Reset password'
    case 'not-found': return 'Not found'
    default: return undefined
  }
}

type RouteLoadState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'not-found'; projectId: string }
  | { status: 'error'; message: string }

function readBrowserSessionStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null
    return window.sessionStorage
  } catch {
    return null
  }
}

function App() {
  const [route, setRoute] = useState<AppRoute>(() => readBrowserRoute())
  const [guestSessionActive, setGuestSessionActive] = useState<boolean>(() =>
    hasGuestSessionFlag(readBrowserSessionStorage()),
  )
  const [routeLoadState, setRouteLoadState] = useState<RouteLoadState>({ status: 'idle' })
  const [confirmDiscardReload, setConfirmDiscardReload] = useState(false)
  const [confirmDiscardSignOut, setConfirmDiscardSignOut] = useState(false)
  const [confirmDiscardClear, setConfirmDiscardClear] = useState(false)
  const [projectOpenError, setProjectOpenError] = useState<{ id: string; view: 'review' | 'brief'; message: string } | null>(null)
  const [authActionError, setAuthActionError] = useState<string | null>(null)
  const [state, dispatch] = useReducer(
    workspaceReducer,
    initialWorkspaceState,
    (base) => {
      const initialPage = routeToWorkspacePage(readBrowserRoute())
      return initialPage ? { ...base, page: initialPage } : base
    },
  )

  // Stable serialized patch signatures:
  // - lastSavedPatchSignatureRef reflects ONLY what was actually persisted.
  // - lastScheduledSignatureRef prevents infinite re-scheduling on a failed save.
  const lastSavedPatchSignatureRef = useRef<string | null>(null)
  const lastScheduledSignatureRef = useRef<string | null>(null)
  const hydratedProjectIdRef = useRef<string | null>(null)
  const currentAuthUserIdRef = useRef<string | null>(null)

  const handlePasswordRecovery = useCallback(() => {
    setRoute(navigateToPath(formatRoutePath({ name: 'reset-password' })))
  }, [])
  const handleAuthUserChange = useCallback((nextUserId: string | null, previousUserId: string | null) => {
    currentAuthUserIdRef.current = nextUserId
    if (previousUserId !== null && nextUserId !== previousUserId) {
      lastSavedPatchSignatureRef.current = null
      lastScheduledSignatureRef.current = null
      hydratedProjectIdRef.current = null
      setConfirmDiscardReload(false)
      setConfirmDiscardSignOut(false)
      setAuthActionError(null)
      dispatch({ type: 'cleared' })
    }
  }, [])
  const auth = useAuth(undefined, {
    onPasswordRecovery: handlePasswordRecovery,
    onUserChange: handleAuthUserChange,
  })
  const localRepository = useMemo(() => new LocalStorageProjectRepository(), [])
  const activeRepository = useMemo<ProjectRepository>(() => {
    if (auth.status === 'authenticated' && auth.user && supabaseClient) {
      return createSupabaseProjectRepository(supabaseClient, auth.user.id)
    }
    return localRepository
  }, [auth.status, auth.user, localRepository])

  const handleSaveSucceeded = useCallback((_updated: unknown, savedPatch: unknown) => {
    lastSavedPatchSignatureRef.current = computePatchSignature(savedPatch)
  }, [])

  const workspace = useProjectWorkspace(activeRepository, { onSaveSucceeded: handleSaveSucceeded })
  const { activeProject, saveStatus, openProject, scheduleAutosave, flushPendingSave } = workspace
  const activeProjectIdValue = activeProject?.id ?? null
  const [localProjectsForMigration, setLocalProjectsForMigration] = useState<ProjectSummary[]>([])
  const runnerRef = useRef<AnalysisRunner | null>(null)
  if (runnerRef.current === null) runnerRef.current = new AnalysisRunner()
  const runner = runnerRef.current

  // Load local guest project list when signed into cloud mode for explicit migration.
  useEffect(() => {
    if (activeRepository.mode !== 'cloud') return
    let cancelled = false
    localRepository.list().then(
      (result) => { if (!cancelled) setLocalProjectsForMigration(result.projects) },
      () => { if (!cancelled) setLocalProjectsForMigration([]) },
    )
    return () => { cancelled = true }
  }, [activeRepository.mode, localRepository, route.name])

  const activeProjectId = activeProjectIdValue ?? (
    (route.name === 'project-review' || route.name === 'project-brief') ? route.projectId : LOCAL_PROJECT_ID
  )

  useEffect(() => {
    return subscribeToPopState((nextRoute) => {
      setRoute(nextRoute)
      const nextPage = routeToWorkspacePage(nextRoute)
      if (nextPage) {
        dispatch({ type: 'navigate', page: nextPage })
      }
    })
  }, [])

  // Hydrate persisted projects on direct load, browser refresh, or back/forward navigation.
  useEffect(() => {
    if (route.name !== 'project-review' && route.name !== 'project-brief') {
      return
    }
    if (route.projectId === LOCAL_PROJECT_ID) {
      return
    }
    if (auth.status === 'loading') {
      // Wait for session restoration so cloud project refreshes do not falsely query localStorage.
      return
    }
    if (activeProjectIdValue === route.projectId) {
      return
    }
    if (!isValidProjectId(route.projectId)) {
      return
    }

    let cancelled = false
    const targetProjectId = route.projectId
    const targetPage: WorkspacePage = route.name === 'project-brief' ? 'brief' : 'review'

    void (async () => {
      setRouteLoadState({ status: 'loading' })
      try {
        const record = await openProject(targetProjectId)
        if (cancelled) return
        if (!record) {
          setRouteLoadState({ status: 'not-found', projectId: targetProjectId })
          return
        }
        const hydratedState = workspaceReducer(initialWorkspaceState, { type: 'project-loaded', record, page: targetPage })
        const hydratedSig = computePatchSignature(stateToProjectPatch(hydratedState))
        lastSavedPatchSignatureRef.current = hydratedSig
        lastScheduledSignatureRef.current = hydratedSig
        hydratedProjectIdRef.current = record.id
        setConfirmDiscardReload(false)
        dispatch({ type: 'project-loaded', record, page: targetPage })
        setRouteLoadState({ status: 'idle' })
      } catch (error) {
        if (cancelled) return
        const message = error instanceof Error ? error.message : 'Could not load the requested project.'
        setRouteLoadState({ status: 'error', message })
      }
    })()

    return () => {
      cancelled = true
    }
  }, [route, activeProjectIdValue, openProject, auth.status])

  // Debounced autosave ONLY when the serialized ProjectPatch actually changes.
  const currentPatch = useMemo(() => ({
    draftRequest: state.request,
    originalRequest: state.result?.originalRequest ?? '',
    analysisContext: state.context,
    analysisResult: state.result,
    generatedBrief: state.generatedBrief,
    editableBrief: state.editableBrief,
    checklist: state.checklist,
    questionWorkspace: state.questionWorkspace,
    clarifications: state.clarifications,
  }), [
    state.request,
    state.context,
    state.result,
    state.generatedBrief,
    state.editableBrief,
    state.checklist,
    state.questionWorkspace,
    state.clarifications,
  ])

  useEffect(() => {
    if (!activeProjectIdValue) return
    if (hydratedProjectIdRef.current !== activeProjectIdValue) return
    if (saveStatus.kind === 'conflict') return
    if (state.isAnalyzing) return
    if (route.name !== 'new-analysis' && route.name !== 'project-review' && route.name !== 'project-brief') return

    const nextSignature = computePatchSignature(currentPatch)
    if (nextSignature === lastSavedPatchSignatureRef.current) return
    if (nextSignature === lastScheduledSignatureRef.current) return

    lastScheduledSignatureRef.current = nextSignature
    scheduleAutosave(currentPatch)
  }, [
    currentPatch,
    state.isAnalyzing,
    route.name,
    activeProjectIdValue,
    saveStatus.kind,
    scheduleAutosave,
  ])

  const navigateWorkspacePage = (page: WorkspacePage, projectId: string = activeProjectId) => {
    setRouteLoadState({ status: 'idle' })
    const nextRoute = navigateToPath(formatRoutePath(workspacePageToRoute(page, projectId)))
    setRoute(nextRoute)
    dispatch({ type: 'navigate', page })
  }

  const navigateToAuth = (mode: 'sign-in' | 'sign-up' | 'reset-password') => {
    setRouteLoadState({ status: 'idle' })
    setRoute(navigateToPath(formatRoutePath({ name: mode })))
  }

  const resetActiveWorkspaceState = () => {
    lastSavedPatchSignatureRef.current = null
    lastScheduledSignatureRef.current = null
    hydratedProjectIdRef.current = null
    setConfirmDiscardReload(false)
    setConfirmDiscardSignOut(false)
    setConfirmDiscardClear(false)
    setProjectOpenError(null)
    setAuthActionError(null)
    workspace.clearActiveProject()
    dispatch({ type: 'cleared' })
  }

  const handleSignOut = async (forceDiscard = false) => {
    setAuthActionError(null)
    if (activeProjectIdValue && !forceDiscard) {
      const flushed = await flushPendingSave()
      if (!flushed) {
        setConfirmDiscardSignOut(true)
        setAuthActionError('Unsaved changes could not be saved. Retry saving, export a Markdown backup, or confirm sign out to discard them.')
        return
      }
    }
    const outcome = await auth.signOut()
    if (!outcome.ok) {
      setAuthActionError(`Sign out failed: ${outcome.message}. Your authenticated workspace has been retained.`)
      return
    }
    setGuestSessionFlag(readBrowserSessionStorage(), false)
    setGuestSessionActive(false)
    resetActiveWorkspaceState()
    setRoute(navigateToPath(formatRoutePath({ name: 'new-analysis' })))
  }

  const handleAuthenticated = () => {
    // Always reset in-memory workspace state on explicit sign-in completion so
    // cloud autosave cannot target a stale local or prior-account project ID.
    setGuestSessionFlag(readBrowserSessionStorage(), false)
    setGuestSessionActive(false)
    resetActiveWorkspaceState()
    navigateToProjects()
  }

  const handleContinueAsGuest = () => {
    setGuestSessionFlag(readBrowserSessionStorage(), true)
    setGuestSessionActive(true)
    navigateWorkspacePage('new-analysis', LOCAL_PROJECT_ID)
  }

  const handleMigrateLocalProjects = async (
    selectedIds: string[],
    options?: { generateNewIdOnCollision?: boolean },
  ) => {
    const initiatingUserId = auth.user?.id
    const summary = await migrateLocalProjectsToCloud(selectedIds, localRepository, activeRepository, {
      expectedUserId: initiatingUserId,
      getCurrentUserId: () => currentAuthUserIdRef.current,
      generateNewIdOnCollision: options?.generateNewIdOnCollision,
    })
    await workspace.refreshList()
    return summary
  }

  const navigateToProjects = () => {
    setRouteLoadState({ status: 'idle' })
    setProjectOpenError(null)
    setRoute(navigateToPath(formatRoutePath({ name: 'projects' })))
    void navigateToProjectsSequentially({
      hasActiveProject: Boolean(activeProjectIdValue),
      flushPendingSave,
      refreshList: workspace.refreshList,
    })
  }

  const handleCreateProject = async (name: string) => {
    const created = await workspace.createProject({ name })
    const hydratedState = workspaceReducer(initialWorkspaceState, { type: 'project-loaded', record: created, page: 'new-analysis' })
    const hydratedSig = computePatchSignature(stateToProjectPatch(hydratedState))
    lastSavedPatchSignatureRef.current = hydratedSig
    lastScheduledSignatureRef.current = hydratedSig
    hydratedProjectIdRef.current = created.id
    setConfirmDiscardReload(false)
    dispatch({ type: 'project-loaded', record: created, page: 'new-analysis' })
    setRouteLoadState({ status: 'idle' })
    setRoute(navigateToPath(formatRoutePath({ name: 'new-analysis' })))
  }

  const handleOpenProject = async (id: string, view: 'review' | 'brief') => {
    setRouteLoadState({ status: 'loading' })
    setProjectOpenError(null)
    try {
      const record = await workspace.openProject(id)
      if (!record) {
        const message = activeRepository.mode === 'cloud'
          ? 'This cloud project was not found or access was denied.'
          : 'This local project does not exist in this browser.'
        setRouteLoadState({ status: 'not-found', projectId: id })
        setProjectOpenError({ id, view, message })
        return
      }
      const hydratedState = workspaceReducer(initialWorkspaceState, { type: 'project-loaded', record, page: view })
      const hydratedSig = computePatchSignature(stateToProjectPatch(hydratedState))
      lastSavedPatchSignatureRef.current = hydratedSig
      lastScheduledSignatureRef.current = hydratedSig
      hydratedProjectIdRef.current = record.id
      setConfirmDiscardReload(false)
      setConfirmDiscardClear(false)
      dispatch({ type: 'project-loaded', record, page: view })
      setRouteLoadState({ status: 'idle' })
      setProjectOpenError(null)
      setRoute(navigateToPath(formatRoutePath(workspacePageToRoute(view, record.id))))
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not load the selected project.'
      setRouteLoadState({ status: 'error', message })
      setProjectOpenError({ id, view, message })
    }
  }

  const handleDeleteProject = async (id: string) => {
    const deletingActive = workspace.activeProject?.id === id
    await workspace.deleteProject(id)
    if (deletingActive) {
      lastSavedPatchSignatureRef.current = null
      lastScheduledSignatureRef.current = null
      hydratedProjectIdRef.current = null
      setConfirmDiscardReload(false)
      dispatch({ type: 'cleared' })
    }
  }

  const handleExportLocalSnapshot = () => {
    if (!state.result || !state.editableBrief || !state.checklist || !state.questionWorkspace) return
    const md = formatAllWorkspaceMarkdown({
      result: state.result,
      brief: state.editableBrief,
      checklist: state.checklist,
      questions: state.questionWorkspace,
    })
    downloadMarkdownFile(md, `${workspace.activeProject?.name ?? state.editableBrief.title}-local-backup`)
  }

  const handleReloadAfterConflict = async () => {
    if (workspace.hasUnsavedChanges && !confirmDiscardReload) {
      setConfirmDiscardReload(true)
      return
    }
    const reloaded = await workspace.reloadActiveProject()
    setConfirmDiscardReload(false)
    if (reloaded) {
      const hydratedState = workspaceReducer(initialWorkspaceState, { type: 'project-loaded', record: reloaded, page: state.page })
      const hydratedSig = computePatchSignature(stateToProjectPatch(hydratedState))
      lastSavedPatchSignatureRef.current = hydratedSig
      lastScheduledSignatureRef.current = hydratedSig
      hydratedProjectIdRef.current = reloaded.id
      dispatch({ type: 'project-loaded', record: reloaded, page: state.page })
    }
  }

  const handleClearWorkspace = async (forceDiscard = false) => {
    const decision = await resolveClearWorkspaceDecision({
      hasActiveProject: Boolean(workspace.activeProject),
      hasUnsavedChanges: workspace.hasUnsavedChanges || workspace.saveStatus.kind === 'error',
      hasConflict: workspace.saveStatus.kind === 'conflict',
      forceDiscard,
      flushPendingSave,
    })
    if (decision === 'confirm-discard') {
      setConfirmDiscardClear(true)
      return
    }
    resetActiveWorkspaceState()
  }

  const analyze = () => {
    if (runner.isRunning) return

    const validation = validateClientRequest(state.request)
    if (!validation.valid) {
      dispatch({ type: 'analysis-invalid', message: validation.message })
      return
    }

    dispatch({ type: 'analysis-started' })
    const reusableClarifications = state.result && state.request === state.result.originalRequest
      ? state.clarifications
      : []
    const startingState = state
    const startingProject = workspace.activeProject

    void runner.run(startingState.request, {
      ...startingState.context,
      clarifications: reusableClarifications,
    }).then(async (outcome) => {
      if (outcome.status === 'success') {
        const nextState = workspaceReducer(startingState, { type: 'analysis-succeeded', result: outcome.result })
        const patch = stateToProjectPatch(nextState)
        const patchSig = computePatchSignature(patch)
        lastScheduledSignatureRef.current = patchSig
        setConfirmDiscardClear(false)
        dispatch({ type: 'analysis-succeeded', result: outcome.result })

        let targetProjectId = LOCAL_PROJECT_ID
        try {
          const persisted = await persistAnalysisResult({
            activeProject: startingProject,
            originalRequest: outcome.result.originalRequest,
            projectName: deriveDefaultProjectName(outcome.result.originalRequest, outcome.result.projectType),
            analysisContext: startingState.context,
            patch,
            createProject: workspace.createProject,
            saveNow: workspace.saveNow,
          })
          if (persisted.project) {
            hydratedProjectIdRef.current = persisted.project.id
            if (persisted.createdNewProject) {
              lastSavedPatchSignatureRef.current = patchSig
            }
          }
          targetProjectId = persisted.targetProjectId
        } catch (error) {
          // Storage failure leaves analysis usable in memory without creating an empty project shell.
          const message = error instanceof Error ? error.message : 'Could not persist the new analysis.'
          setAuthActionError(`Analysis completed in memory, but saving failed: ${message}`)
          if (
            startingProject &&
            startingProject.originalRequest.trim().length > 0 &&
            startingProject.originalRequest !== outcome.result.originalRequest
          ) {
            hydratedProjectIdRef.current = null
            targetProjectId = LOCAL_PROJECT_ID
          } else {
            targetProjectId = startingProject?.id ?? LOCAL_PROJECT_ID
          }
        }

        const nextRoute = navigateToPath(formatRoutePath(workspacePageToRoute('review', targetProjectId)))
        setRoute(nextRoute)
      } else if (outcome.status === 'invalid' || outcome.status === 'error') {
        dispatch({ type: outcome.status === 'invalid' ? 'analysis-invalid' : 'analysis-failed', message: outcome.message })
      }
    }).catch((error: unknown) => {
      const message = error instanceof Error && error.message
        ? `Analysis failed unexpectedly: ${error.message}`
        : 'Analysis failed unexpectedly. Please try again.'
      dispatch({ type: 'analysis-failed', message })
    })
  }

  const rootEntryView = route.name === 'new-analysis'
    ? resolveRootEntryView({
        authStatus: auth.status,
        isRecoveryMode: auth.isRecoveryMode,
        guestSessionActive,
      })
    : null

  const activePage = rootEntryView && rootEntryView !== 'workspace'
    ? null
    : routeToWorkspacePage(route)
  const effectiveSectionLabel =
    rootEntryView === 'checking-session'
      ? 'Checking session'
      : rootEntryView === 'auth'
        ? (auth.isRecoveryMode ? 'Reset password' : 'Sign in')
        : sectionLabelForRoute(route)

  const isInvalidProjectIdRoute =
    (route.name === 'project-review' || route.name === 'project-brief') &&
    route.projectId !== LOCAL_PROJECT_ID &&
    !isValidProjectId(route.projectId)

  const renderProjectRouteFallback = () => {
    if (isInvalidProjectIdRoute) {
      return (
        <div className="space-y-4">
          <PlaceholderPanel
            label="Invalid project URL"
            heading="Project ID is not a valid UUID"
            description="Open an existing local project from the Projects dashboard or start a new analysis."
          />
          <Button type="button" variant="primary" onClick={navigateToProjects}>
            Open projects
          </Button>
        </div>
      )
    }
    const isCloudMode = activeRepository.mode === 'cloud'
    const isPersistedUuidRoute =
      (route.name === 'project-review' || route.name === 'project-brief') &&
      route.projectId !== LOCAL_PROJECT_ID &&
      isValidProjectId(route.projectId)

    if (isPersistedUuidRoute && auth.status === 'loading') {
      return (
        <PlaceholderPanel
          label="Checking session"
          heading="Restoring authentication session..."
          description="Confirming whether this project belongs to your cloud account or local guest storage."
        />
      )
    }
    if (routeLoadState.status === 'loading') {
      return (
        <PlaceholderPanel
          label="Loading workspace"
          heading={isCloudMode ? 'Restoring cloud project...' : 'Restoring local project...'}
          description="Re-validating stored evidence quotes against the immutable original request."
        />
      )
    }
    if (routeLoadState.status === 'not-found') {
      return (
        <div className="space-y-4">
          <PlaceholderPanel
            label="Project not found"
            heading={isCloudMode
              ? 'This cloud project was not found or access was denied'
              : 'This local project does not exist in this browser'}
            description={isCloudMode
              ? 'It may have been deleted or belongs to a different account.'
              : 'It may have been deleted or created in a different browser profile. Local guest projects are not synced across devices.'}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="primary" onClick={navigateToProjects}>
              Open projects
            </Button>
            <Button type="button" variant="secondary" onClick={() => navigateWorkspacePage('new-analysis', LOCAL_PROJECT_ID)}>
              New analysis
            </Button>
          </div>
        </div>
      )
    }
    if (routeLoadState.status === 'error') {
      return (
        <div className="space-y-4">
          <PlaceholderPanel
            label="Load failed"
            heading="Could not restore stored project"
            description={routeLoadState.message}
          />
          <Button type="button" variant="primary" onClick={navigateToProjects}>
            Back to projects
          </Button>
        </div>
      )
    }
    return null
  }

  const routeFallback = (route.name === 'project-review' || route.name === 'project-brief')
    ? renderProjectRouteFallback()
    : null

  return (
    <AppShell
      activePage={activePage}
      activeSectionLabel={effectiveSectionLabel}
      activeProjectName={workspace.activeProject?.name ?? null}
      hasResult={state.result !== null}
      saveStatus={workspace.saveStatus}
      supabaseEnvState={supabaseEnvState}
      authStatus={auth.status}
      userEmail={auth.user?.email ?? null}
      onNavigate={(page) => {
        if (rootEntryView === 'auth' && page === 'new-analysis') {
          handleContinueAsGuest()
          return
        }
        navigateWorkspacePage(page)
      }}
      onOpenProjects={navigateToProjects}
      onOpenSignIn={supabaseClient ? () => navigateToAuth('sign-in') : undefined}
      onSignOut={auth.status === 'authenticated' ? () => void handleSignOut() : undefined}
      isProjectsActive={route.name === 'projects'}
    >
      {workspace.crossTabNotice && workspace.saveStatus.kind !== 'conflict' && (
        <div
          role="status"
          className="print-hide mb-5 flex flex-col gap-2 rounded-[6px] border border-[#D49A4A]/45 bg-[#141417] px-4 py-3 text-[12px] text-[#D49A4A] sm:flex-row sm:items-center sm:justify-between"
        >
          <span>{workspace.crossTabNotice.message}</span>
          <div className="flex flex-wrap items-center gap-2">
            {state.result && (
              <Button
                type="button"
                variant="secondary"
                className="min-h-8 px-2.5 py-1 text-xs"
                onClick={handleExportLocalSnapshot}
              >
                Export local copy (.md)
              </Button>
            )}
            {workspace.crossTabNotice.kind === 'updated' && (
              <Button
                type="button"
                variant="secondary"
                className="min-h-8 px-2.5 py-1 text-xs"
                onClick={() => void handleReloadAfterConflict()}
              >
                Reload latest version
              </Button>
            )}
            <Button
              type="button"
              variant="quiet"
              className="min-h-8 px-2 py-1 text-xs"
              onClick={workspace.dismissCrossTabNotice}
            >
              Dismiss
            </Button>
          </div>
        </div>
      )}

      {workspace.saveStatus.kind === 'conflict' && (
        <div
          role="alert"
          className="print-hide mb-5 space-y-2.5 rounded-[6px] border border-[#D49A4A]/50 bg-[#141417] px-4 py-3 text-[12px] text-[#D49A4A]"
        >
          <p>{workspace.saveStatus.message} Your unsaved local edits are preserved below.</p>
          {confirmDiscardReload && (
            <p className="font-medium text-[#ECECEF]">
              Discard your unsaved local edits and replace them with the latest stored revision?
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {state.result && (
              <Button
                type="button"
                variant="secondary"
                className="min-h-8 px-2.5 py-1 text-xs"
                onClick={handleExportLocalSnapshot}
              >
                Export local copy (.md)
              </Button>
            )}
            {confirmDiscardReload ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-8 border-[#C26458]/50 px-2.5 py-1 text-xs text-[#D48379] hover:border-[#C26458]"
                  onClick={() => void handleReloadAfterConflict()}
                >
                  Confirm discard &amp; reload
                </Button>
                <Button
                  type="button"
                  variant="quiet"
                  className="min-h-8 px-2 py-1 text-xs"
                  onClick={() => setConfirmDiscardReload(false)}
                >
                  Keep my edits
                </Button>
              </>
            ) : (
              <Button
                type="button"
                variant="secondary"
                className="min-h-8 px-2.5 py-1 text-xs"
                onClick={() => void handleReloadAfterConflict()}
              >
                Reload latest version
              </Button>
            )}
          </div>
        </div>
      )}

      {authActionError && (
        <div
          role="alert"
          className="print-hide mb-5 space-y-2.5 rounded-[6px] border border-[#C26458]/50 bg-[#141417] px-4 py-3 text-[12px] text-[#D48379]"
        >
          <p>{authActionError}</p>
          <div className="flex flex-wrap items-center gap-2">
            {state.result && (
              <Button
                type="button"
                variant="secondary"
                className="min-h-8 px-2.5 py-1 text-xs"
                onClick={handleExportLocalSnapshot}
              >
                Export local copy (.md)
              </Button>
            )}
            {confirmDiscardSignOut && (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-8 border-[#C26458]/50 px-2.5 py-1 text-xs text-[#D48379] hover:border-[#C26458]"
                  onClick={() => void handleSignOut(true)}
                >
                  Discard unsaved &amp; sign out
                </Button>
                <Button
                  type="button"
                  variant="quiet"
                  className="min-h-8 px-2 py-1 text-xs"
                  onClick={() => {
                    setConfirmDiscardSignOut(false)
                    setAuthActionError(null)
                  }}
                >
                  Stay signed in
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {workspace.saveStatus.kind === 'error' && (
        <div
          role="alert"
          className="print-hide mb-5 flex flex-col gap-2 rounded-[6px] border border-[#C26458]/50 bg-[#141417] px-4 py-3 text-[12px] text-[#D48379] sm:flex-row sm:items-center sm:justify-between"
        >
          <span>{workspace.saveStatus.message}</span>
          <div className="flex flex-wrap items-center gap-2">
            {state.result && (
              <Button
                type="button"
                variant="secondary"
                className="min-h-8 px-2.5 py-1 text-xs"
                onClick={handleExportLocalSnapshot}
              >
                Export local copy (.md)
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              className="min-h-8 px-2.5 py-1 text-xs"
              onClick={() => void workspace.retrySave()}
            >
              Retry save
            </Button>
            {workspace.saveStatus.code === 'auth-expired' && supabaseClient && (
              <Button
                type="button"
                variant="primary"
                className="min-h-8 px-2.5 py-1 text-xs"
                onClick={() => navigateToAuth('sign-in')}
              >
                Sign in again
              </Button>
            )}
          </div>
        </div>
      )}

      {workspace.activeProject && workspace.activeProject.quarantinedEvidenceCount > 0 && (
        <div
          role="status"
          className="print-hide mb-5 flex flex-col gap-2 rounded-[6px] border border-[#D49A4A]/45 bg-[#141417] px-4 py-2.5 text-[12px] text-[#D49A4A] sm:flex-row sm:items-center sm:justify-between"
        >
          <span>
            {workspace.activeProject.quarantinedEvidenceCount} invalid or tampered evidence item(s) were quarantined during load to preserve &ldquo;No quote, no claim.&rdquo;
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {state.result && (
              <Button
                type="button"
                variant="secondary"
                className="min-h-8 px-2.5 py-1 text-xs"
                onClick={handleExportLocalSnapshot}
              >
                Export backup (.md)
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              className="min-h-8 px-2.5 py-1 text-xs"
              onClick={() => {
                if (!workspace.activeProject) return
                void workspace.saveNow(
                  workspace.activeProject.id,
                  workspace.activeProject.revision,
                  currentPatch,
                  { allowQuarantinedOverwrite: true },
                )
              }}
            >
              Acknowledge &amp; save cleaned copy
            </Button>
          </div>
        </div>
      )}

      {confirmDiscardClear && (
        <div
          role="alert"
          className="print-hide mb-5 space-y-2.5 rounded-[6px] border border-[#D49A4A]/50 bg-[#141417] px-4 py-3 text-[12px] text-[#D49A4A]"
        >
          <p>
            This workspace has unsaved changes or a revision conflict. Export a backup, keep editing, or confirm discarding them before clearing.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {state.result && (
              <Button
                type="button"
                variant="secondary"
                className="min-h-8 px-2.5 py-1 text-xs"
                onClick={handleExportLocalSnapshot}
              >
                Export local copy (.md)
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              className="min-h-8 border-[#C26458]/50 px-2.5 py-1 text-xs text-[#D48379] hover:border-[#C26458]"
              onClick={() => void handleClearWorkspace(true)}
            >
              Discard unsaved &amp; clear
            </Button>
            <Button
              type="button"
              variant="quiet"
              className="min-h-8 px-2 py-1 text-xs"
              onClick={() => setConfirmDiscardClear(false)}
            >
              Keep editing
            </Button>
          </div>
        </div>
      )}

      {route.name === 'new-analysis' && rootEntryView === 'checking-session' && (
        <PlaceholderPanel
          label="Checking session"
          heading="Restoring authentication session..."
          description="Checking whether you already have an active cloud session before loading your workspace."
        />
      )}
      {route.name === 'new-analysis' && rootEntryView === 'auth' && (
        <AuthPage
          mode={auth.isRecoveryMode ? 'reset-password' : 'sign-in'}
          configured={Boolean(supabaseClient)}
          envState={supabaseEnvState}
          isRecoveryMode={auth.isRecoveryMode}
          isAuthenticated={auth.status === 'authenticated'}
          currentEmail={auth.user?.email ?? null}
          onSwitchMode={(nextMode) => navigateToAuth(nextMode)}
          onSignIn={auth.signIn}
          onSignUp={auth.signUp}
          onRequestReset={auth.requestPasswordReset}
          onUpdatePassword={auth.updatePassword}
          onAuthenticated={handleAuthenticated}
          onContinueAsGuest={handleContinueAsGuest}
        />
      )}
      {route.name === 'new-analysis' && rootEntryView === 'workspace' && (
        <NewAnalysisPage
          request={state.request}
          context={state.context}
          analysisStale={state.analysisStale}
          error={state.error}
          isAnalyzing={state.isAnalyzing}
          hasResult={state.result !== null}
          onRequestChange={(request) => dispatch({ type: 'request-changed', request })}
          onContextChange={(context) => dispatch({ type: 'context-changed', context })}
          onSelectSample={(request) => dispatch({ type: 'sample-selected', request })}
          onClear={() => void handleClearWorkspace(false)}
          onAnalyze={analyze}
        />
      )}
      {route.name === 'project-review' && (
        routeFallback ?? (
          <AnalysisReviewPage
            result={state.result}
            analysisStale={state.analysisStale}
            clarifications={state.clarifications}
            onReanalyze={analyze}
            onNavigateToBrief={() => navigateWorkspacePage('brief', activeProjectId)}
          />
        )
      )}
      {route.name === 'project-brief' && (
        routeFallback ?? (
          <GeneratedBriefPage
            result={state.result}
            analysisStale={state.analysisStale}
            storageMode={activeRepository.mode}
            hasPersistedProject={Boolean(workspace.activeProject)}
            clarifications={state.clarifications}
            generated={state.generatedBrief}
            editable={state.editableBrief}
            checklist={state.checklist}
            questionWorkspace={state.questionWorkspace}
            onSectionEdit={(sectionId, changes) => dispatch({ type: 'brief-section-edited', sectionId, changes })}
            onTitleEdit={(title) => dispatch({ type: 'brief-title-edited', title })}
            onAddNote={(text) => dispatch({ type: 'brief-note-added', text })}
            onEditNote={(noteId, text) => dispatch({ type: 'brief-note-edited', noteId, text })}
            onRemoveNote={(noteId) => dispatch({ type: 'brief-note-removed', noteId })}
            onReset={() => dispatch({ type: 'brief-reset' })}
            onToggleChecklistItem={(itemId) => dispatch({ type: 'checklist-item-toggled', itemId })}
            onAddChecklistItem={(description, status) => dispatch({ type: 'checklist-item-added', description, status })}
            onEditChecklistItem={(itemId, description) => dispatch({ type: 'checklist-item-edited', itemId, description })}
            onRemoveChecklistItem={(itemId) => dispatch({ type: 'checklist-item-removed', itemId })}
            onEditChecklistNote={(itemId, note) => dispatch({ type: 'checklist-item-note-edited', itemId, note })}
            onEditQuestion={(questionId, wording) => dispatch({ type: 'question-wording-edited', questionId, wording })}
            onChangeQuestionPriority={(questionId, priority) => dispatch({ type: 'question-priority-changed', questionId, priority })}
            onToggleQuestionResolved={(questionId) => dispatch({ type: 'question-resolution-toggled', questionId })}
            onAddQuestion={(wording, priority) => dispatch({ type: 'user-question-added', wording, priority })}
            onRemoveQuestion={(questionId) => dispatch({ type: 'user-question-removed', questionId })}
            onResetQuestionWording={(questionId) => dispatch({ type: 'question-wording-reset', questionId })}
            onRecordClarification={(clarification) => dispatch({ type: 'clarification-recorded', clarification })}
            onRemoveClarification={(questionId) => dispatch({ type: 'clarification-removed', questionId })}
          />
        )
      )}
      {route.name === 'projects' && (
        <ProjectsPage
          projects={workspace.projects}
          corruptedCount={workspace.corruptedCount}
          warnings={workspace.listWarnings}
          loadError={workspace.listError}
          openError={projectOpenError?.message ?? null}
          onRetryOpenProject={projectOpenError ? () => void handleOpenProject(projectOpenError.id, projectOpenError.view) : undefined}
          onDismissOpenError={projectOpenError ? () => setProjectOpenError(null) : undefined}
          activeProjectId={workspace.activeProject?.id ?? null}
          storageMode={activeRepository.mode}
          userEmail={auth.user?.email ?? null}
          canSignIn={Boolean(supabaseClient)}
          localProjectsForMigration={activeRepository.mode === 'cloud' ? localProjectsForMigration : []}
          onOpenSignIn={() => navigateToAuth('sign-in')}
          onMigrateLocalProjects={activeRepository.mode === 'cloud' ? handleMigrateLocalProjects : undefined}
          onCreateProject={handleCreateProject}
          onOpenProject={(id, view) => void handleOpenProject(id, view)}
          onRenameProject={async (id, name, expectedRevision) => {
            await workspace.renameProject(id, name, expectedRevision)
          }}
          onDeleteProject={handleDeleteProject}
          onStartNewAnalysis={() => {
            lastSavedPatchSignatureRef.current = null
            lastScheduledSignatureRef.current = null
            hydratedProjectIdRef.current = null
            setConfirmDiscardReload(false)
            workspace.clearActiveProject()
            dispatch({ type: 'cleared' })
            navigateWorkspacePage('new-analysis', LOCAL_PROJECT_ID)
          }}
        />
      )}
      {(route.name === 'sign-in' || route.name === 'sign-up' || route.name === 'reset-password') && (
        <AuthPage
          mode={route.name}
          configured={Boolean(supabaseClient)}
          envState={supabaseEnvState}
          isRecoveryMode={auth.isRecoveryMode}
          isAuthenticated={auth.status === 'authenticated'}
          currentEmail={auth.user?.email ?? null}
          onSwitchMode={(nextMode) => navigateToAuth(nextMode)}
          onSignIn={auth.signIn}
          onSignUp={auth.signUp}
          onRequestReset={auth.requestPasswordReset}
          onUpdatePassword={auth.updatePassword}
          onAuthenticated={handleAuthenticated}
          onContinueAsGuest={handleContinueAsGuest}
        />
      )}
      {route.name === 'share' && (
        <div className="space-y-6">
          <div>
            <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-[#ECECEF]">Shared brief</h1>
            <p className="mt-1 text-[13px] leading-5 text-[#8A8A91]">
              Controlled project sharing with server-enforced viewer, commenter, and editor permissions is not enabled yet.
            </p>
          </div>
          <PlaceholderPanel
            label="Route foundation · /share/:token"
            heading="Share access is not active yet"
            description="No project data is loaded or authorized from share tokens until database-enforced Row Level Security and token verification are deployed."
          />
          <div>
            <Button type="button" variant="secondary" onClick={() => navigateWorkspacePage('new-analysis', LOCAL_PROJECT_ID)}>
              Return to new analysis
            </Button>
          </div>
        </div>
      )}
      {route.name === 'not-found' && (
        <div className="space-y-6">
          <div>
            <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-[#ECECEF]">Page not found</h1>
            <p className="mt-1 text-[13px] leading-5 text-[#8A8A91]">
              The requested path does not match a BriefReady route.
            </p>
          </div>
          <PlaceholderPanel
            label="Route not found"
            heading={route.pathname}
            description="Return to the main workspace to start a new analysis or open project routes."
          />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="primary" onClick={() => navigateWorkspacePage('new-analysis', LOCAL_PROJECT_ID)}>
              Go to new analysis
            </Button>
            <Button type="button" variant="secondary" onClick={navigateToProjects}>
              Open projects
            </Button>
          </div>
        </div>
      )}
    </AppShell>
  )
}

export default App
