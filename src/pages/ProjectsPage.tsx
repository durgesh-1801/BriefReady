import { useState, type FormEvent } from 'react'
import { Button } from '../components/Button.tsx'
import { PlaceholderPanel } from '../components/PlaceholderPanel.tsx'
import { formatReadableTimestamp } from '../utils/formatTimestamp.ts'
import type { MigrationSummary } from '../utils/projectMigration.ts'
import { MAX_PROJECT_NAME_LENGTH, validateProjectName, type ProjectStorageMode, type ProjectSummary } from '../utils/projectRecord.ts'

interface ProjectsPageProps {
  projects: readonly ProjectSummary[]
  corruptedCount: number
  warnings: readonly string[]
  loadError: string | null
  openError?: string | null
  onRetryOpenProject?: () => void
  onDismissOpenError?: () => void
  activeProjectId: string | null
  storageMode?: ProjectStorageMode
  userEmail?: string | null
  canSignIn?: boolean
  localProjectsForMigration?: readonly ProjectSummary[]
  onOpenSignIn?: () => void
  onMigrateLocalProjects?: (selectedIds: string[], options?: { generateNewIdOnCollision?: boolean }) => Promise<MigrationSummary>
  onCreateProject: (name: string) => Promise<void>
  onOpenProject: (id: string, view: 'review' | 'brief') => void
  onRenameProject: (id: string, name: string, expectedRevision: number) => Promise<void>
  onDeleteProject: (id: string) => Promise<void>
  onStartNewAnalysis: () => void
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message
  return fallback
}

export function ProjectsPage({
  projects,
  corruptedCount,
  warnings,
  loadError,
  openError = null,
  onRetryOpenProject,
  onDismissOpenError,
  activeProjectId,
  storageMode = 'local-guest',
  userEmail = null,
  canSignIn = false,
  localProjectsForMigration = [],
  onOpenSignIn,
  onMigrateLocalProjects,
  onCreateProject,
  onOpenProject,
  onRenameProject,
  onDeleteProject,
  onStartNewAnalysis,
}: ProjectsPageProps) {
  const [newName, setNewName] = useState('')
  const [createError, setCreateError] = useState<string | null>(null)
  const [isCreating, setIsCreating] = useState(false)

  const [searchQuery, setSearchQuery] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [editError, setEditError] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const [selectedMigrationIds, setSelectedMigrationIds] = useState<string[]>([])
  const [confirmingMigration, setConfirmingMigration] = useState(false)
  const [isMigrating, setIsMigrating] = useState(false)
  const [migrationSummary, setMigrationSummary] = useState<MigrationSummary | null>(null)

  const isCloudMode = storageMode === 'cloud'

  const toggleMigrationSelection = (id: string) => {
    setSelectedMigrationIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
    setConfirmingMigration(false)
  }

  const handleConfirmMigration = async (generateNewIdOnCollision = false) => {
    if (!onMigrateLocalProjects || selectedMigrationIds.length === 0) return
    setIsMigrating(true)
    setActionError(null)
    try {
      const summary = await onMigrateLocalProjects(selectedMigrationIds, { generateNewIdOnCollision })
      setMigrationSummary(summary)
      setConfirmingMigration(false)
      setSelectedMigrationIds([])
    } catch (error) {
      setActionError(errorMessage(error, 'Could not migrate selected local projects.'))
    } finally {
      setIsMigrating(false)
    }
  }

  const normalizedQuery = searchQuery.trim().toLowerCase()
  const filteredProjects = normalizedQuery
    ? projects.filter((project) => project.name.toLowerCase().includes(normalizedQuery))
    : projects

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const check = validateProjectName(newName)
    if (!check.valid) {
      setCreateError(check.message)
      return
    }
    setCreateError(null)
    setActionError(null)
    setIsCreating(true)
    try {
      await onCreateProject(check.name)
      setNewName('')
    } catch (error) {
      setCreateError(errorMessage(error, 'Could not create the project.'))
    } finally {
      setIsCreating(false)
    }
  }

  const startRename = (project: ProjectSummary) => {
    setEditingId(project.id)
    setEditDraft(project.name)
    setEditError(null)
    setConfirmDeleteId(null)
    setActionError(null)
  }

  const handleRename = async (event: FormEvent<HTMLFormElement>, project: ProjectSummary) => {
    event.preventDefault()
    const check = validateProjectName(editDraft)
    if (!check.valid) {
      setEditError(check.message)
      return
    }
    setEditError(null)
    setActionError(null)
    setBusyId(project.id)
    try {
      await onRenameProject(project.id, check.name, project.revision)
      setEditingId(null)
      setEditDraft('')
    } catch (error) {
      setEditError(errorMessage(error, 'Could not rename the project.'))
    } finally {
      setBusyId(null)
    }
  }

  const handleDelete = async (id: string) => {
    setActionError(null)
    setBusyId(id)
    try {
      await onDeleteProject(id)
      setConfirmDeleteId(null)
    } catch (error) {
      setActionError(errorMessage(error, 'Could not delete the project.'))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-col gap-3 border-b border-[#222225] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-[#ECECEF]">
            {isCloudMode ? 'Cloud projects' : 'Projects'}
          </h1>
          <p className="mt-1 text-[13px] leading-5 text-[#8A8A91]">
            {isCloudMode
              ? `Private Supabase workspaces owned by ${userEmail ?? 'your account'}. Enforced server-side with Row Level Security.`
              : 'Manage local guest workspaces saved in this browser. No sign-in required.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isCloudMode && canSignIn && onOpenSignIn && (
            <Button type="button" variant="secondary" onClick={onOpenSignIn}>
              Sign in for cloud
            </Button>
          )}
          <Button type="button" variant="secondary" onClick={onStartNewAnalysis}>
            New analysis
          </Button>
        </div>
      </div>

      {isCloudMode ? (
        <div className="rounded-[6px] border border-[#4E8A6E]/35 bg-[#141417] px-4 py-3 text-[12px] leading-5 text-[#8A8A91]">
          <span className="font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-[#4E8A6E]">Cloud workspace</span>
          <span className="mx-2 text-[#323236]">·</span>
          Projects are stored in your private Supabase account. Local guest projects are kept separately and are never uploaded without your confirmation.
        </div>
      ) : (
        <div className="rounded-[6px] border border-[#222225] bg-[#141417] px-4 py-3 text-[12px] leading-5 text-[#8A8A91]">
          <span className="font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-[#ECECEF]">Local guest storage</span>
          <span className="mx-2 text-[#323236]">·</span>
          Projects are stored locally in this browser only. Browser storage is <strong className="font-medium text-[#B4B4BC]">not</strong> encrypted or secure cloud persistence—export important briefs as Markdown before clearing browser data.
        </div>
      )}

      {isCloudMode && onMigrateLocalProjects && localProjectsForMigration.length > 0 && (
        <section className="space-y-3 rounded-[6px] border border-[#222225] bg-[#141417] p-4 sm:p-5" aria-labelledby="migration-heading">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 id="migration-heading" className="text-[14px] font-semibold text-[#ECECEF]">
                Import local guest projects to cloud
              </h2>
              <p className="text-[12px] text-[#8A8A91]">
                Select projects to copy into your account. Duplicates are skipped and local copies are never deleted.
              </p>
            </div>
            <span className="font-mono text-[11px] text-[#8A8A91]">
              {localProjectsForMigration.length} local available
            </span>
          </div>

          <ul className="divide-y divide-[#222225] rounded-[6px] border border-[#222225] bg-[#0E0E10]">
            {localProjectsForMigration.map((localProj) => {
              const checked = selectedMigrationIds.includes(localProj.id)
              return (
                <li key={localProj.id} className="flex items-center gap-3 px-3 py-2.5 text-[13px]">
                  <input
                    id={`migrate-${localProj.id}`}
                    type="checkbox"
                    checked={checked}
                    disabled={isMigrating}
                    onChange={() => toggleMigrationSelection(localProj.id)}
                    className="size-4 accent-[#4E8A6E]"
                  />
                  <label htmlFor={`migrate-${localProj.id}`} className="min-w-0 flex-1 cursor-pointer">
                    <span className="font-medium text-[#ECECEF]">{localProj.name}</span>
                    <span className="ml-2 font-mono text-[11px] text-[#8A8A91]">
                      rev {localProj.revision} · saved {formatReadableTimestamp(localProj.updatedAt)}
                    </span>
                  </label>
                </li>
              )
            })}
          </ul>

          {confirmingMigration ? (
            <div className="flex flex-wrap items-center gap-2 rounded-[6px] border border-[#4E8A6E]/45 bg-[#0E0E10] px-3 py-2.5 text-[12px] text-[#ECECEF]">
              <span>Upload {selectedMigrationIds.length} selected project(s) to {userEmail}? Local copies stay untouched.</span>
              <Button type="button" variant="primary" className="min-h-8 px-2.5 py-1 text-xs" disabled={isMigrating} onClick={() => void handleConfirmMigration()}>
                {isMigrating ? 'Uploading...' : 'Confirm upload'}
              </Button>
              <Button type="button" variant="quiet" className="min-h-8 px-2 py-1 text-xs" disabled={isMigrating} onClick={() => setConfirmingMigration(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                className="min-h-8 px-3 py-1 text-xs"
                disabled={selectedMigrationIds.length === 0 || isMigrating}
                onClick={() => setConfirmingMigration(true)}
              >
                Migrate selected ({selectedMigrationIds.length})
              </Button>
            </div>
          )}

          {migrationSummary && (
            <div role="status" className="space-y-1.5 rounded-[6px] border border-[#222225] bg-[#0E0E10] p-3 text-[12px]">
              <p className="font-medium text-[#ECECEF]">
                Migration finished: {migrationSummary.migratedCount} uploaded, {migrationSummary.skippedCount} skipped, {migrationSummary.collisionCount} collision(s), {migrationSummary.failedCount} failed.
              </p>
              <ul className="space-y-1 text-[#B4B4BC]">
                {migrationSummary.results.map((item) => (
                  <li key={item.projectId}>
                    <span className={
                      item.status === 'migrated'
                        ? 'text-[#4E8A6E]'
                        : item.status === 'skipped-duplicate' || item.status === 'uuid-collision'
                          ? 'text-[#D49A4A]'
                          : 'text-[#D48379]'
                    }>
                      [{item.status}]
                    </span>{' '}
                    <span className="font-medium text-[#ECECEF]">{item.name}</span> — {item.message}
                  </li>
                ))}
              </ul>
              {migrationSummary.collisionCount > 0 && (
                <Button
                  type="button"
                  variant="secondary"
                  className="mt-2 min-h-8 px-2.5 py-1 text-xs"
                  disabled={isMigrating}
                  onClick={() => {
                    const collisionIds = migrationSummary.results
                      .filter((r) => r.status === 'uuid-collision')
                      .map((r) => r.projectId)
                    setIsMigrating(true)
                    setActionError(null)
                    void onMigrateLocalProjects(collisionIds, { generateNewIdOnCollision: true })
                      .then(setMigrationSummary)
                      .catch((error) => setActionError(errorMessage(error, 'Could not retry collisions with new IDs.')))
                      .finally(() => setIsMigrating(false))
                  }}
                >
                  Retry collision(s) with new cloud ID
                </Button>
              )}
            </div>
          )}
        </section>
      )}

      {loadError && (
        <div role="alert" className="rounded-[6px] border border-[#C26458]/45 bg-[#141417] px-4 py-3 text-[13px] text-[#D48379]">
          {loadError}
        </div>
      )}

      {openError && (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-[6px] border border-[#C26458]/50 bg-[#141417] px-4 py-3 text-[13px] text-[#D48379] sm:flex-row sm:items-center sm:justify-between"
        >
          <span>{openError}</span>
          <div className="flex flex-wrap items-center gap-2">
            {onRetryOpenProject && (
              <Button
                type="button"
                variant="secondary"
                className="min-h-8 px-2.5 py-1 text-xs"
                onClick={onRetryOpenProject}
              >
                Retry
              </Button>
            )}
            {onDismissOpenError && (
              <Button
                type="button"
                variant="quiet"
                className="min-h-8 px-2 py-1 text-xs"
                onClick={onDismissOpenError}
              >
                Dismiss
              </Button>
            )}
          </div>
        </div>
      )}

      {actionError && (
        <div role="alert" className="rounded-[6px] border border-[#C26458]/45 bg-[#141417] px-4 py-3 text-[13px] text-[#D48379]">
          {actionError}
        </div>
      )}

      {(corruptedCount > 0 || warnings.length > 0) && (
        <div role="status" className="rounded-[6px] border border-[#D49A4A]/45 bg-[#141417] px-4 py-3 text-[12px] text-[#D49A4A]">
          <p className="font-medium">
            {corruptedCount > 0
              ? `${corruptedCount} stored project record(s) could not be loaded safely and were skipped.`
              : 'Storage notices:'}
          </p>
          {warnings.length > 0 && (
            <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-[#B4B4BC]">
              {warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <form onSubmit={handleCreate} className="rounded-[6px] border border-[#222225] bg-[#141417] p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="new-project-name" className="text-[13px] font-medium text-[#ECECEF]">
                {isCloudMode ? 'Create a new cloud project' : 'Create a new local project'}
              </label>
              <span className="font-mono text-[10px] tabular-nums text-[#8A8A91]">
                {newName.length} / {MAX_PROJECT_NAME_LENGTH}
              </span>
            </div>
            <input
              id="new-project-name"
              value={newName}
              maxLength={MAX_PROJECT_NAME_LENGTH}
              disabled={isCreating}
              aria-invalid={Boolean(createError)}
              onChange={(event) => {
                setNewName(event.currentTarget.value)
                if (createError) setCreateError(null)
              }}
              placeholder="e.g. Jaipur Craft Co. Redesign"
              className="block min-h-9 w-full rounded-[6px] border border-[#222225] bg-[#0E0E10] px-3 text-[13px] text-[#ECECEF] placeholder:text-[#8A8A91]/60 focus:border-[#ECECEF] focus:outline-none disabled:cursor-not-allowed"
            />
          </div>
          <Button type="submit" variant="primary" className="shrink-0" disabled={isCreating}>
            {isCreating ? 'Creating...' : 'Create project'}
          </Button>
        </div>
        {createError && (
          <p role="alert" className="mt-2 text-[12px] font-medium text-[#D48379]">
            {createError}
          </p>
        )}
      </form>

      {projects.length === 0 ? (
        <PlaceholderPanel
          label={isCloudMode ? 'Empty cloud workspace' : 'Empty workspace'}
          heading={isCloudMode ? 'No cloud projects yet' : 'No local projects yet'}
          description={isCloudMode
            ? 'Create a project above or run an analysis from New analysis to save a private workspace to your Supabase account.'
            : 'Create a project above or run an analysis from New analysis to automatically save a local guest workspace in this browser.'}
        />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[#8A8A91]">
              Recent projects ({filteredProjects.length})
            </h2>
            <div className="w-full sm:max-w-xs">
              <label htmlFor="project-search" className="sr-only">Filter projects by name</label>
              <input
                id="project-search"
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.currentTarget.value)}
                placeholder="Search projects..."
                className="block min-h-9 w-full rounded-[6px] border border-[#222225] bg-[#0E0E10] px-3 text-[13px] text-[#ECECEF] placeholder:text-[#8A8A91]/60 focus:border-[#ECECEF] focus:outline-none"
              />
            </div>
          </div>

          {filteredProjects.length === 0 ? (
            <p className="rounded-[6px] border border-[#222225] bg-[#141417] px-4 py-5 text-[13px] text-[#8A8A91]">
              {isCloudMode ? 'No cloud projects match' : 'No local projects match'} &ldquo;{searchQuery}&rdquo;.
            </p>
          ) : (
            <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {filteredProjects.map((project) => {
                const isActive = project.id === activeProjectId
                const isEditing = editingId === project.id
                const isConfirmingDelete = confirmDeleteId === project.id
                const isBusy = busyId === project.id

                return (
                  <article
                    key={project.id}
                    className={`flex min-w-0 flex-col rounded-[6px] border bg-[#141417] p-4 ${
                      isActive ? 'border-[#323236]' : 'border-[#222225]'
                    }`}
                  >
                    <div className="flex min-w-0 items-start justify-between gap-2">
                      <span className={`rounded-[4px] border border-[#222225] bg-[#0E0E10] px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] ${
                        project.storageMode === 'cloud' ? 'text-[#4E8A6E]' : 'text-[#8A8A91]'
                      }`}>
                        {project.storageMode === 'cloud' ? 'Cloud' : 'Local guest'}
                      </span>
                      <span className="font-mono text-[10px] tabular-nums text-[#8A8A91]">
                        rev {project.revision}
                      </span>
                    </div>

                    {isEditing ? (
                      <form onSubmit={(event) => void handleRename(event, project)} className="mt-3 space-y-2">
                        <label htmlFor={`rename-${project.id}`} className="block text-[11px] font-medium text-[#8A8A91]">
                          Project name
                        </label>
                        <input
                          id={`rename-${project.id}`}
                          value={editDraft}
                          maxLength={MAX_PROJECT_NAME_LENGTH}
                          disabled={isBusy}
                          onChange={(event) => {
                            setEditDraft(event.currentTarget.value)
                            if (editError) setEditError(null)
                          }}
                          className="block min-h-9 w-full rounded-[6px] border border-[#323236] bg-[#0E0E10] px-2.5 text-[13px] text-[#ECECEF] focus:border-[#ECECEF] focus:outline-none"
                        />
                        {editError && (
                          <p role="alert" className="text-[11px] font-medium text-[#D48379]">{editError}</p>
                        )}
                        <div className="flex items-center gap-2">
                          <Button type="submit" variant="primary" className="min-h-8 px-2.5 py-1 text-xs" disabled={isBusy}>
                            Save
                          </Button>
                          <Button
                            type="button"
                            variant="quiet"
                            className="min-h-8 px-2.5 py-1 text-xs"
                            disabled={isBusy}
                            onClick={() => {
                              setEditingId(null)
                              setEditError(null)
                            }}
                          >
                            Cancel
                          </Button>
                        </div>
                      </form>
                    ) : (
                      <h3 className="mt-3 break-words text-[15px] font-semibold tracking-[-0.015em] text-[#ECECEF]">
                        {project.name}
                      </h3>
                    )}

                    <div className="mt-2.5 space-y-1 text-[12px] text-[#8A8A91]">
                      {project.hasAnalysis ? (
                        <p>
                          <span className="capitalize text-[#B4B4BC]">{(project.projectType ?? 'unknown').replaceAll('-', ' ')}</span>
                          <span className="mx-1.5 text-[#323236]">·</span>
                          <span className="font-mono tabular-nums text-[#ECECEF]">{project.readinessPercentage}%</span> ready
                          {project.clarificationCount > 0 && project.clarificationReadinessPercentage !== project.readinessPercentage && (
                            <span className="ml-1 text-[#4E8A6E]">
                              ({project.clarificationReadinessPercentage}% clarified)
                            </span>
                          )}
                        </p>
                      ) : (
                        <p>No analysis run yet</p>
                      )}
                      <p className="font-mono text-[11px] text-[#8A8A91]">
                        Last saved {formatReadableTimestamp(project.updatedAt)}
                      </p>
                    </div>

                    {(project.analysisStale || project.quarantinedEvidenceCount > 0) && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {project.analysisStale && (
                          <span className="rounded-[4px] border border-[#D49A4A]/45 bg-[#0E0E10] px-1.5 py-0.5 text-[10px] font-medium text-[#D49A4A]">
                            Analysis stale
                          </span>
                        )}
                        {project.quarantinedEvidenceCount > 0 && (
                          <span className="rounded-[4px] border border-[#C26458]/45 bg-[#0E0E10] px-1.5 py-0.5 text-[10px] font-medium text-[#D48379]">
                            {project.quarantinedEvidenceCount} invalid evidence quarantined
                          </span>
                        )}
                      </div>
                    )}

                    <div className="mt-auto min-w-0 pt-4">
                      {isConfirmingDelete ? (
                        <div className="space-y-2 rounded-[6px] border border-[#C26458]/45 bg-[#0E0E10] p-2.5">
                          <p className="text-[11px] text-[#D48379]">
                            {project.storageMode === 'cloud'
                              ? `Delete “${project.name}” permanently from your cloud workspace?`
                              : `Delete “${project.name}” permanently from this browser?`}
                          </p>
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <Button
                              type="button"
                              variant="secondary"
                              className="min-h-8 border-[#C26458]/50 px-2.5 py-1 text-xs text-[#D48379] hover:border-[#C26458]"
                              disabled={isBusy}
                              onClick={() => void handleDelete(project.id)}
                            >
                              {isBusy ? 'Deleting...' : 'Confirm delete'}
                            </Button>
                            <Button
                              type="button"
                              variant="quiet"
                              className="min-h-8 px-2.5 py-1 text-xs"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              Cancel
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5 border-t border-[#222225] pt-3">
                          <Button
                            type="button"
                            variant="secondary"
                            className="min-h-8 px-2.5 py-1 text-xs"
                            onClick={() => onOpenProject(project.id, 'review')}
                          >
                            Open review
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            className="min-h-8 px-2.5 py-1 text-xs"
                            onClick={() => onOpenProject(project.id, 'brief')}
                          >
                            Brief
                          </Button>
                          <Button
                            type="button"
                            variant="quiet"
                            className="min-h-8 px-2 py-1 text-xs"
                            onClick={() => startRename(project)}
                          >
                            Rename
                          </Button>
                          <Button
                            type="button"
                            variant="quiet"
                            className="ml-auto min-h-8 px-2 py-1 text-xs text-[#C26458] hover:text-[#D48379]"
                            onClick={() => {
                              setConfirmDeleteId(project.id)
                              setEditingId(null)
                            }}
                          >
                            Delete
                          </Button>
                        </div>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
