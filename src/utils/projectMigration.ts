import { generateProjectId, hydrateProjectRecord, type ProjectRecord } from './projectRecord.ts'
import { RepositoryError, type ProjectRepository } from './projectRepository.ts'

export type MigrationItemStatus = 'migrated' | 'skipped-duplicate' | 'uuid-collision' | 'failed'

export interface MigrationItemResult {
  projectId: string
  cloudProjectId?: string
  name: string
  status: MigrationItemStatus
  message: string
  quarantinedEvidenceCount?: number
}

export interface MigrationSummary {
  results: MigrationItemResult[]
  migratedCount: number
  skippedCount: number
  collisionCount: number
  failedCount: number
}

export interface MigrationOptions {
  /** User ID that initiated the migration. Checked before each item when getCurrentUserId is supplied. */
  expectedUserId?: string
  /** Reads the live authenticated user ID right before each item upload to prevent cross-account writes. */
  getCurrentUserId?: () => string | null
  /** If true, retries a global UUID collision hidden by RLS under a freshly generated cloud UUID. */
  generateNewIdOnCollision?: boolean
}

function buildInitialData(record: ProjectRecord) {
  return {
    originalRequest: record.originalRequest,
    draftRequest: record.draftRequest,
    analysisContext: record.analysisContext,
    analysisResult: record.analysisResult,
    generatedBrief: record.generatedBrief,
    editableBrief: record.editableBrief,
    checklist: record.checklist,
    questionWorkspace: record.questionWorkspace,
    clarifications: record.clarifications,
  }
}

/**
 * Explicitly migrates user-selected local guest projects to a cloud repository.
 * - Inserts a complete validated project record in ONE operation (no empty shell window).
 * - Rechecks authenticated user identity before each item.
 * - Distinguishes own-account duplicates from cross-user UUID collisions hidden by RLS.
 * - Never deletes local guest copies.
 */
export async function migrateLocalProjectsToCloud(
  selectedIds: readonly string[],
  localRepository: ProjectRepository,
  cloudRepository: ProjectRepository,
  options: MigrationOptions = {},
): Promise<MigrationSummary> {
  const results: MigrationItemResult[] = []
  const uniqueIds = Array.from(new Set(selectedIds))
  let accountChanged = false

  for (const id of uniqueIds) {
    if (options.expectedUserId && options.getCurrentUserId) {
      const liveUserId = options.getCurrentUserId()
      if (!liveUserId || liveUserId !== options.expectedUserId) {
        accountChanged = true
      }
    }
    if (accountChanged) {
      results.push({
        projectId: id,
        name: id,
        status: 'failed',
        message: 'Migration stopped because the signed-in account changed. Local copy preserved.',
      })
      continue
    }

    let localRecord: ProjectRecord | null = null
    try {
      localRecord = await localRepository.getById(id)
    } catch (error) {
      results.push({
        projectId: id,
        name: id,
        status: 'failed',
        message: error instanceof Error ? error.message : 'Could not read local project.',
      })
      continue
    }

    if (!localRecord) {
      results.push({
        projectId: id,
        name: id,
        status: 'failed',
        message: 'Local project was not found.',
      })
      continue
    }

    const revalidated = hydrateProjectRecord(localRecord, { forceLocalGuest: true })
    if (!revalidated.ok) {
      results.push({
        projectId: localRecord.id,
        name: localRecord.name,
        status: 'failed',
        message: revalidated.message,
      })
      continue
    }

    const initialData = buildInitialData(revalidated.record)

    try {
      const existingCloud = await cloudRepository.getById(revalidated.record.id)
      if (existingCloud) {
        results.push({
          projectId: revalidated.record.id,
          cloudProjectId: existingCloud.id,
          name: revalidated.record.name,
          status: 'skipped-duplicate',
          message: 'Already exists in your cloud workspace (local copy preserved).',
        })
        continue
      }

      // Single-step insert: no two-step create-then-update window, no empty revision-1 shell.
      const created = await cloudRepository.create({
        id: revalidated.record.id,
        name: revalidated.record.name,
        draftRequest: revalidated.record.draftRequest,
        analysisContext: revalidated.record.analysisContext,
        initialData,
      })

      results.push({
        projectId: revalidated.record.id,
        cloudProjectId: created.id,
        name: revalidated.record.name,
        status: 'migrated',
        message: revalidated.record.quarantinedEvidenceCount > 0
          ? `Uploaded (${revalidated.record.quarantinedEvidenceCount} invalid evidence item(s) quarantined). Local copy preserved.`
          : 'Uploaded to cloud workspace (local copy preserved).',
        quarantinedEvidenceCount: revalidated.record.quarantinedEvidenceCount,
      })
    } catch (error) {
      if (error instanceof RepositoryError && error.code === 'duplicate-project') {
        // getById() returned null right before insert(), so a 23505 means a global PK collision hidden by RLS
        // (unless a concurrent tab inserted into the same account in between).
        let visibleNow: ProjectRecord | null = null
        try {
          visibleNow = await cloudRepository.getById(revalidated.record.id)
        } catch {
          visibleNow = null
        }

        if (visibleNow) {
          results.push({
            projectId: revalidated.record.id,
            cloudProjectId: visibleNow.id,
            name: revalidated.record.name,
            status: 'skipped-duplicate',
            message: 'Already exists in your cloud workspace (local copy preserved).',
          })
          continue
        }

        if (options.generateNewIdOnCollision) {
          try {
            const newId = generateProjectId()
            const createdWithNewId = await cloudRepository.create({
              id: newId,
              name: revalidated.record.name,
              draftRequest: revalidated.record.draftRequest,
              analysisContext: revalidated.record.analysisContext,
              initialData,
            })
            results.push({
              projectId: revalidated.record.id,
              cloudProjectId: createdWithNewId.id,
              name: revalidated.record.name,
              status: 'migrated',
              message: `Uploaded under a new cloud project ID to avoid a UUID collision. Local copy preserved.`,
              quarantinedEvidenceCount: revalidated.record.quarantinedEvidenceCount,
            })
            continue
          } catch (retryError) {
            results.push({
              projectId: revalidated.record.id,
              name: revalidated.record.name,
              status: 'failed',
              message: retryError instanceof Error ? retryError.message : 'Upload failed after UUID collision.',
            })
            continue
          }
        }

        results.push({
          projectId: revalidated.record.id,
          name: revalidated.record.name,
          status: 'uuid-collision',
          message: 'Project ID conflicts with an existing cloud record outside your visible workspace (hidden by RLS). Retry with a new cloud ID; local copy preserved.',
        })
        continue
      }

      results.push({
        projectId: revalidated.record.id,
        name: revalidated.record.name,
        status: 'failed',
        message: error instanceof Error ? error.message : 'Upload failed.',
      })
    }
  }

  return {
    results,
    migratedCount: results.filter((r) => r.status === 'migrated').length,
    skippedCount: results.filter((r) => r.status === 'skipped-duplicate').length,
    collisionCount: results.filter((r) => r.status === 'uuid-collision').length,
    failedCount: results.filter((r) => r.status === 'failed').length,
  }
}
