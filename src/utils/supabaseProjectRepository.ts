import type { SupabaseClient } from '@supabase/supabase-js'
import {
  createProjectRecord,
  hydrateProjectRecord,
  isValidProjectId,
  PROJECT_SCHEMA_VERSION,
  summarizeProjectRecord,
  validateProjectName,
  type ProjectRecord,
  type ProjectStorageMode,
  type ProjectSummary,
} from './projectRecord.ts'
import {
  RepositoryError,
  type CreateProjectInput,
  type ListProjectsResult,
  type ProjectRepository,
  type UpdateProjectInput,
} from './projectRepository.ts'

export interface SupabaseProjectRow {
  id: string
  owner_id: string
  name: string
  schema_version: number
  revision: number
  project_data: Record<string, unknown>
  created_at: string
  updated_at: string
}

export interface GatewayResult<T> {
  data: T | null
  error: { code?: string; status?: number; message: string } | null
}

/**
 * Minimal database gateway matching the Supabase PostgREST operations used by
 * SupabaseProjectRepository. Keeps repository logic unit-testable without a live network.
 */
export interface SupabaseProjectsGateway {
  listRows(): Promise<GatewayResult<SupabaseProjectRow[]>>
  getRowById(id: string): Promise<GatewayResult<SupabaseProjectRow>>
  getRevisionById(id: string): Promise<GatewayResult<{ revision: number }>>
  insertRow(row: {
    id: string
    owner_id: string
    name: string
    schema_version: number
    project_data: Record<string, unknown>
  }): Promise<GatewayResult<SupabaseProjectRow>>
  updateRowWithRevision(
    id: string,
    expectedRevision: number,
    fields: {
      name: string
      schema_version: number
      revision: number
      project_data: Record<string, unknown>
    },
  ): Promise<GatewayResult<SupabaseProjectRow>>
  deleteRow(id: string): Promise<GatewayResult<null>>
}

function mapSupabaseError(error: { code?: string; status?: number; message: string }): RepositoryError {
  const lower = error.message.toLowerCase()
  const code = error.code ?? ''

  if (
    error.status === 401 ||
    code === 'PGRST301' ||
    code === 'PGRST302' ||
    code === 'PGRST303' ||
    lower.includes('jwt expired') ||
    lower.includes('invalid jwt') ||
    lower.includes('token has expired') ||
    lower.includes('not authenticated')
  ) {
    return new RepositoryError(
      'auth-expired',
      'Your session has expired. Sign in again to save or load cloud projects. Local edits remain in memory.',
    )
  }

  if (error.status === 403 || code === '42501' || lower.includes('row-level security')) {
    return new RepositoryError(
      'unauthorized',
      'You do not have permission to access this project.',
    )
  }

  if (code === '23505' || lower.includes('duplicate key')) {
    return new RepositoryError(
      'duplicate-project',
      'A cloud project with this ID already exists.',
    )
  }

  if (code === '23514' || lower.includes('check constraint')) {
    return new RepositoryError(
      'invalid-input',
      'Project data failed server validation constraints (name length or payload size limit).',
    )
  }

  if (lower.includes('revision conflict')) {
    return new RepositoryError(
      'revision-conflict',
      'This project was updated elsewhere. Reload the latest version or export your local edits before saving.',
    )
  }

  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed') ||
    lower.includes('offline')
  ) {
    return new RepositoryError(
      'network-error',
      'Network error communicating with Supabase. Check your connection and try again.',
    )
  }

  return new RepositoryError('storage-unavailable', error.message || 'Cloud storage request failed.')
}

function serializeProjectData(record: ProjectRecord): Record<string, unknown> {
  // Never store authoritative ownership/identity inside project_data JSON.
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

function hydrateFromRow(row: SupabaseProjectRow) {
  const rawPayload = typeof row.project_data === 'object' && row.project_data !== null
    ? row.project_data
    : {}
  return hydrateProjectRecord(
    {
      ...rawPayload,
      // Top-level SQL columns are authoritative; never trust owner/role inside JSON.
      schemaVersion: row.schema_version,
      id: row.id,
      name: row.name,
      storageMode: 'cloud',
      ownerId: row.owner_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      revision: row.revision,
    },
    { forceLocalGuest: false },
  )
}

export class SupabaseProjectRepository implements ProjectRepository {
  readonly mode: ProjectStorageMode = 'cloud'
  private readonly gateway: SupabaseProjectsGateway
  private readonly userId: string

  constructor(gateway: SupabaseProjectsGateway, userId: string) {
    this.gateway = gateway
    this.userId = userId
  }

  async list(): Promise<ListProjectsResult> {
    let result: GatewayResult<SupabaseProjectRow[]>
    try {
      result = await this.gateway.listRows()
    } catch (error) {
      throw mapSupabaseError({ message: error instanceof Error ? error.message : 'Network error' })
    }
    if (result.error) throw mapSupabaseError(result.error)

    const projects: ProjectSummary[] = []
    const warnings: string[] = []
    let corruptedCount = 0

    for (const row of result.data ?? []) {
      const hydrated = hydrateFromRow(row)
      if (!hydrated.ok) {
        corruptedCount += 1
        warnings.push(`Cloud project ${row.id}: ${hydrated.message}`)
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
    let result: GatewayResult<SupabaseProjectRow>
    try {
      result = await this.gateway.getRowById(id)
    } catch (error) {
      throw mapSupabaseError({ message: error instanceof Error ? error.message : 'Network error' })
    }
    if (result.error) throw mapSupabaseError(result.error)
    if (!result.data) return null

    const hydrated = hydrateFromRow(result.data)
    if (!hydrated.ok) throw new RepositoryError(hydrated.code, hydrated.message)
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
    const baseDraft = createProjectRecord({
      id: input.id,
      name: nameCheck.name,
      draftRequest: input.draftRequest,
      analysisContext: input.analysisContext,
    })

    let payloadRecord = baseDraft
    if (input.initialData) {
      const merged: ProjectRecord = {
        ...baseDraft,
        ...input.initialData,
        id: baseDraft.id,
        name: nameCheck.name,
        storageMode: 'cloud',
        ownerId: this.userId,
        revision: 1,
      }
      const validated = hydrateProjectRecord(merged, { forceLocalGuest: false })
      if (!validated.ok) throw new RepositoryError(validated.code, validated.message)
      payloadRecord = validated.record
    }

    let result: GatewayResult<SupabaseProjectRow>
    try {
      result = await this.gateway.insertRow({
        id: payloadRecord.id,
        owner_id: this.userId,
        name: payloadRecord.name,
        schema_version: PROJECT_SCHEMA_VERSION,
        project_data: serializeProjectData(payloadRecord),
      })
    } catch (error) {
      throw mapSupabaseError({ message: error instanceof Error ? error.message : 'Network error' })
    }
    if (result.error) throw mapSupabaseError(result.error)
    if (!result.data) throw new RepositoryError('storage-unavailable', 'Cloud project creation returned no row.')

    const hydrated = hydrateFromRow(result.data)
    if (!hydrated.ok) throw new RepositoryError(hydrated.code, hydrated.message)
    return hydrated.record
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
    if (!isValidProjectId(input.id)) {
      throw new RepositoryError('invalid-input', 'Project ID is not a valid UUID.')
    }
    const existing = await this.getById(input.id)
    if (!existing) {
      throw new RepositoryError('not-found', 'Cloud project was not found or access was denied.')
    }
    if (existing.revision !== input.expectedRevision) {
      throw new RepositoryError(
        'revision-conflict',
        `This project was updated elsewhere (expected revision ${input.expectedRevision}, found ${existing.revision}). Reload the latest version or export your local edits before saving.`,
        existing.revision,
      )
    }
    if (existing.quarantinedEvidenceCount > 0 && !input.allowQuarantinedOverwrite) {
      throw new RepositoryError(
        'corrupted-record',
        `Stored cloud data contained ${existing.quarantinedEvidenceCount} invalid or tampered evidence item(s). Export a backup and explicitly confirm saving a cleaned copy.`,
      )
    }

    let nextName = existing.name
    if (input.patch.name !== undefined) {
      const nameCheck = validateProjectName(input.patch.name)
      if (!nameCheck.valid) throw new RepositoryError('invalid-input', nameCheck.message)
      nextName = nameCheck.name
    }

    const candidate: ProjectRecord = {
      ...existing,
      ...input.patch,
      name: nextName,
      revision: existing.revision + 1,
    }
    const validated = hydrateProjectRecord(candidate, { forceLocalGuest: false })
    if (!validated.ok) throw new RepositoryError(validated.code, validated.message)

    let result: GatewayResult<SupabaseProjectRow>
    try {
      result = await this.gateway.updateRowWithRevision(input.id, input.expectedRevision, {
        name: validated.record.name,
        schema_version: PROJECT_SCHEMA_VERSION,
        revision: input.expectedRevision + 1,
        project_data: serializeProjectData(validated.record),
      })
    } catch (error) {
      throw mapSupabaseError({ message: error instanceof Error ? error.message : 'Network error' })
    }
    if (result.error) throw mapSupabaseError(result.error)

    if (!result.data) {
      // Distinguish revision conflict vs deletion after our initial read.
      const check = await this.gateway.getRevisionById(input.id)
      if (check.error) throw mapSupabaseError(check.error)
      if (!check.data) {
        throw new RepositoryError('not-found', 'Cloud project was deleted or is no longer accessible.')
      }
      throw new RepositoryError(
        'revision-conflict',
        `This project was updated elsewhere (expected revision ${input.expectedRevision}, found ${check.data.revision}). Reload the latest version or export your local edits before saving.`,
        check.data.revision,
      )
    }

    const hydrated = hydrateFromRow(result.data)
    if (!hydrated.ok) throw new RepositoryError(hydrated.code, hydrated.message)
    return hydrated.record
  }

  async remove(id: string): Promise<void> {
    if (!isValidProjectId(id)) {
      throw new RepositoryError('invalid-input', 'Project ID is not a valid UUID.')
    }
    let result: GatewayResult<null>
    try {
      result = await this.gateway.deleteRow(id)
    } catch (error) {
      throw mapSupabaseError({ message: error instanceof Error ? error.message : 'Network error' })
    }
    if (result.error) throw mapSupabaseError(result.error)
  }
}

function extractGatewayError(
  error: { code?: string; message: string; status?: number } | null,
  status?: number,
): { code?: string; status?: number; message: string } | null {
  if (!error) return null
  const resolvedStatus = typeof error.status === 'number'
    ? error.status
    : typeof status === 'number'
      ? status
      : undefined
  return {
    code: error.code,
    status: resolvedStatus,
    message: error.message,
  }
}

export function createSupabaseProjectsGateway(client: SupabaseClient): SupabaseProjectsGateway {
  const columns = 'id, owner_id, name, schema_version, revision, project_data, created_at, updated_at'
  return {
    async listRows() {
      const { data, error, status } = await client
        .from('projects')
        .select(columns)
        .order('updated_at', { ascending: false })
      return {
        data: (data as SupabaseProjectRow[] | null) ?? null,
        error: extractGatewayError(error, status),
      }
    },
    async getRowById(id) {
      const { data, error, status } = await client
        .from('projects')
        .select(columns)
        .eq('id', id)
        .maybeSingle()
      return {
        data: (data as SupabaseProjectRow | null) ?? null,
        error: extractGatewayError(error, status),
      }
    },
    async getRevisionById(id) {
      const { data, error, status } = await client
        .from('projects')
        .select('revision')
        .eq('id', id)
        .maybeSingle()
      return {
        data: (data as { revision: number } | null) ?? null,
        error: extractGatewayError(error, status),
      }
    },
    async insertRow(row) {
      const { data, error, status } = await client
        .from('projects')
        .insert(row)
        .select(columns)
        .single()
      return {
        data: (data as SupabaseProjectRow | null) ?? null,
        error: extractGatewayError(error, status),
      }
    },
    async updateRowWithRevision(id, expectedRevision, fields) {
      const { data, error, status } = await client
        .from('projects')
        .update(fields)
        .eq('id', id)
        .eq('revision', expectedRevision)
        .select(columns)
        .maybeSingle()
      return {
        data: (data as SupabaseProjectRow | null) ?? null,
        error: extractGatewayError(error, status),
      }
    },
    async deleteRow(id) {
      const { error, status } = await client
        .from('projects')
        .delete()
        .eq('id', id)
      return {
        data: null,
        error: extractGatewayError(error, status),
      }
    },
  }
}

export function createSupabaseProjectRepository(client: SupabaseClient, userId: string): SupabaseProjectRepository {
  return new SupabaseProjectRepository(createSupabaseProjectsGateway(client), userId)
}
