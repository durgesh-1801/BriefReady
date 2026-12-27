import type { AnalysisResult, EvidencedRequirement, Evidence } from '../engine/types.ts'
import { validateRequirementEvidence } from '../engine/evidenceValidator.ts'
import type { ExtractionCategory } from '../engine/extractors.ts'

export type BriefEntryStatus = 'confirmed' | 'to-be-confirmed' | 'context'

export interface BriefEntry {
  id: string
  text: string
  status: BriefEntryStatus
  evidence: Evidence[]
  sourceRequirementId?: string
  origin: 'engine'
}

export interface GeneratedBriefSection {
  id: string
  heading: string
  content: string
  entries: BriefEntry[]
}

export interface GeneratedBriefDocument {
  title: string
  sections: GeneratedBriefSection[]
}

export interface EditableBriefSection extends GeneratedBriefSection {
  generatedHeading: string
  generatedContent: string
  isEdited: boolean
}

export interface UserBriefNote {
  id: string
  text: string
  origin: 'user'
}

export interface EditableBriefDocument {
  title: string
  generatedTitle: string
  titleEdited: boolean
  sections: EditableBriefSection[]
  userNotes: UserBriefNote[]
}

const PROJECT_TYPE_LABELS: Readonly<Record<AnalysisResult['projectType'], string>> = {
  website: 'Website',
  'mobile-application': 'Mobile application',
  'web-application': 'Web application or dashboard',
  'general-software': 'General software project',
  unknown: 'Not determined',
}

const SECTION_DEFINITIONS: readonly {
  id: string
  heading: string
  categories?: readonly ExtractionCategory[]
  status?: 'confirmed' | 'to-be-confirmed'
}[] = [
  { id: 'overview', heading: 'Project overview' },
  { id: 'scope-deliverables', heading: 'Confirmed scope and deliverables', categories: ['deliverable', 'quantity'], status: 'confirmed' },
  { id: 'features', heading: 'Confirmed features', categories: ['feature'], status: 'confirmed' },
  { id: 'platforms-constraints', heading: 'Confirmed platforms and constraints', categories: ['platform'], status: 'confirmed' },
  { id: 'dates-timelines', heading: 'Confirmed dates and timelines', categories: ['timeline'], status: 'confirmed' },
  { id: 'budget', heading: 'Confirmed budget', status: 'confirmed' },
  { id: 'responsibilities', heading: 'Confirmed responsibilities', categories: ['responsibility'], status: 'confirmed' },
  { id: 'open-decisions', heading: 'Open decisions', status: 'to-be-confirmed' },
  { id: 'clarification-notes', heading: 'Important clarification notes' },
]

/** Builds a document from the actual result while keeping confirmed facts separate from unresolved items. */
export function createGeneratedBrief(result: AnalysisResult): GeneratedBriefDocument {
  const entriesBySection = new Map<string, BriefEntry[]>()
  for (const section of SECTION_DEFINITIONS) entriesBySection.set(section.id, [])

  const confirmedRequirements = result.confirmedRequirements.filter((requirement) =>
    validateRequirementEvidence(requirement, result.originalRequest).valid,
  )
  for (const requirement of confirmedRequirements) {
    const section = requirement.id === 'decision-budget'
      ? 'budget'
      : sectionForCategory(candidateCategory(requirement, result))
    if (!section) continue
    entriesBySection.get(section)?.push({
      id: `confirmed-${requirement.id}`,
      text: requirement.description,
      status: 'confirmed',
      evidence: [...requirement.evidence],
      sourceRequirementId: requirement.id,
      origin: 'engine',
    })
  }

  const overviewEntries: BriefEntry[] = [{
    id: 'project-type-context',
    text: `Detected project type (review aid): ${PROJECT_TYPE_LABELS[result.projectType]}. Confirmed project facts appear in their respective sections.`,
    status: 'context',
    evidence: [],
    origin: 'engine',
  }]
  entriesBySection.set('overview', overviewEntries)

  const openDecisionEntries: BriefEntry[] = [
    ...result.unclearRequirements.map((requirement) => ({
      id: `unclear-${requirement.id}`,
      text: `To be confirmed — ${requirement.description}. ${requirement.reason}`,
      status: 'to-be-confirmed' as const,
      evidence: [...requirement.evidence],
      sourceRequirementId: requirement.id,
      origin: 'engine' as const,
    })),
    ...result.missingDecisions.map((requirement) => ({
      id: `missing-${requirement.id}`,
      text: `To be confirmed — ${requirement.description}. This decision was not mentioned in the original request.`,
      status: 'to-be-confirmed' as const,
      evidence: [],
      sourceRequirementId: requirement.id,
      origin: 'engine' as const,
    })),
  ]
  entriesBySection.set('open-decisions', openDecisionEntries)

  const clarificationEntries: BriefEntry[] = result.contradictions.map((contradiction) => ({
    id: `contradiction-${contradiction.id}`,
    text: `To be confirmed — Potential ${contradiction.category} conflict. Statement 1: “${contradiction.first.statement}” Statement 2: “${contradiction.second.statement}” Human review required. ${contradiction.explanation}`,
    status: 'to-be-confirmed',
    evidence: [contradiction.first.evidence, contradiction.second.evidence],
    origin: 'engine',
  }))
  if (clarificationEntries.length === 0) {
    clarificationEntries.push({
      id: 'no-detected-contradictions',
      text: 'No potential contradictions were identified by the current deterministic checks.',
      status: 'context',
      evidence: [],
      origin: 'engine',
    })
  }
  entriesBySection.set('clarification-notes', clarificationEntries)

  return {
    title: 'Project brief',
    sections: SECTION_DEFINITIONS.map((definition) => {
      const entries = entriesBySection.get(definition.id) ?? []
      const status = definition.status
      return {
        id: definition.id,
        heading: definition.heading,
        content: contentForSection(definition.id, entries, status),
        entries,
      }
    }),
  }
}

export function createEditableBrief(generated: GeneratedBriefDocument): EditableBriefDocument {
  return {
    title: generated.title,
    generatedTitle: generated.title,
    titleEdited: false,
    sections: generated.sections.map((section) => ({
      ...section,
      entries: [...section.entries],
      generatedHeading: section.heading,
      generatedContent: section.content,
      isEdited: false,
    })),
    userNotes: [],
  }
}

export function editBriefTitle(brief: EditableBriefDocument, title: string): EditableBriefDocument {
  return { ...brief, title, titleEdited: title !== brief.generatedTitle }
}

export function editBriefSection(
  brief: EditableBriefDocument,
  sectionId: string,
  changes: Partial<Pick<EditableBriefSection, 'heading' | 'content'>>,
): EditableBriefDocument {
  return {
    ...brief,
    sections: brief.sections.map((section) => {
      if (section.id !== sectionId) return section
      const nextSection = { ...section, ...changes }
      return {
        ...nextSection,
        isEdited: nextSection.heading !== nextSection.generatedHeading || nextSection.content !== nextSection.generatedContent,
      }
    }),
  }
}

export function addUserBriefNote(brief: EditableBriefDocument, text: string): EditableBriefDocument {
  const nextId = brief.userNotes.reduce((maximum, note) => {
    const value = Number(note.id.replace(/^user-note-/u, ''))
    return Number.isInteger(value) ? Math.max(maximum, value) : maximum
  }, 0) + 1
  return {
    ...brief,
    userNotes: [...brief.userNotes, { id: `user-note-${nextId}`, text, origin: 'user' }],
  }
}

export function editUserBriefNote(brief: EditableBriefDocument, noteId: string, text: string): EditableBriefDocument {
  return {
    ...brief,
    userNotes: brief.userNotes.map((note) => note.id === noteId ? { ...note, text } : note),
  }
}

export function removeUserBriefNote(brief: EditableBriefDocument, noteId: string): EditableBriefDocument {
  return { ...brief, userNotes: brief.userNotes.filter((note) => note.id !== noteId) }
}

export function resetEditableBrief(generated: GeneratedBriefDocument): EditableBriefDocument {
  return createEditableBrief(generated)
}

function candidateCategory(requirement: EvidencedRequirement, result: AnalysisResult): ExtractionCategory | undefined {
  const starts = new Set(requirement.evidence.map((evidence) => `${evidence.start}-${evidence.end}`))
  return result.candidates.find((candidate) => starts.has(`${candidate.evidence.start}-${candidate.evidence.end}`))?.category
}

function sectionForCategory(category: ExtractionCategory | undefined): string | undefined {
  switch (category) {
    case 'deliverable':
    case 'quantity': return 'scope-deliverables'
    case 'feature': return 'features'
    case 'platform': return 'platforms-constraints'
    case 'timeline': return 'dates-timelines'
    case 'responsibility': return 'responsibilities'
    default: return undefined
  }
}

function contentForSection(
  sectionId: string,
  entries: readonly BriefEntry[],
  status: 'confirmed' | 'to-be-confirmed' | undefined,
): string {
  if (entries.length > 0) return entries.map((entry) => entry.text).join('\n')
  if (status === 'confirmed') return 'No confirmed details in this category yet.'
  if (sectionId === 'open-decisions') return 'No open decisions were returned by the analysis.'
  return 'No additional clarification notes.'
}
