import type { PotentialContradiction, ContradictionCategory } from './contradictions.ts'
import { extractCandidates } from './extractors.ts'
import type { ExtractionCandidate, ExtractionCategory } from './extractors.ts'
import { segmentRequest } from './segmenter.ts'
import { validateEvidence } from './evidenceValidator.ts'
import type { VagueTermCategory, VagueTermDetection } from './vagueTerms.ts'
import type { Evidence } from './types.ts'

export type ProjectType =
  | 'website'
  | 'mobile-application'
  | 'web-application'
  | 'general-software'
  | 'unknown'

export type ChecklistDecisionStatus =
  | 'addressed-clearly'
  | 'mentioned-but-unclear'
  | 'missing'
  | 'potentially-conflicting'

export interface ChecklistDecisionTemplate {
  key: string
  label: string
  candidateCategories?: readonly ExtractionCategory[]
  candidateKeywords?: readonly string[]
  vagueCategories?: readonly VagueTermCategory[]
  contradictionCategories?: readonly ContradictionCategory[]
  applicablePatterns?: readonly RegExp[]
  notApplicablePatterns?: readonly RegExp[]
  mentionPatterns?: readonly RegExp[]
  clearPatterns?: readonly RegExp[]
}

export type ChecklistTemplates = Readonly<
  Partial<Record<ProjectType, readonly ChecklistDecisionTemplate[]>>
>

interface ChecklistDecisionBase {
  key: string
  label: string
  explanation: string
}

export interface AddressedChecklistDecision extends ChecklistDecisionBase {
  status: 'addressed-clearly'
  evidence: [Evidence, ...Evidence[]]
}

export interface UnclearChecklistDecision extends ChecklistDecisionBase {
  status: 'mentioned-but-unclear'
  evidence: [Evidence, ...Evidence[]]
}

export interface MissingChecklistDecision extends ChecklistDecisionBase {
  status: 'missing'
  evidence: []
}

export interface ConflictingChecklistDecision extends ChecklistDecisionBase {
  status: 'potentially-conflicting'
  evidence: [Evidence, Evidence, ...Evidence[]]
}

export type ChecklistDecision =
  | AddressedChecklistDecision
  | UnclearChecklistDecision
  | MissingChecklistDecision
  | ConflictingChecklistDecision

const COMMON_DONE_PATTERNS = [
  /\b(?:acceptance criteria|definition of done|success criteria)\b/iu,
  /\bdone when\b/iu,
  /\b(?:fix|improve)\b[^.!?]{0,32}\b(?:website|site|app|application|dashboard)\b/iu,
] as const

const COMMON_SCOPE_MENTION = [
  /\b(?:website|web site|site|landing page|mobile app|app|application|dashboard|online store|logo|software project|software system)\b/iu,
] as const
const COMMON_SCOPE_CLEAR = [
  /\b\d+[- ]page\s+(?:portfolio\s+)?site\b/iu,
  /\b(?:portfolio\s+)?site\s+for\s+(?:my|our)\s+\p{L}+/iu,
  /\bonline store for\s+(?:my|our)\s+\p{L}+/iu,
  /\blanding page for\s+(?:my|our|the)\s+\p{L}+/iu,
  /\b(?:redo|redesign|create|make)\s+(?:me\s+)?(?:our|my|the)?\s*logo\b/iu,
] as const

const COMMON_BUDGET_MENTION = [ /\b(?:budget|cost|price|fee|spend)\b/iu ] as const
const COMMON_BUDGET_CLEAR = [ /\b(?:budget|cost|price|fee)\s*(?:is|of|:|=)?\s*(?:[$£€]\s?\d[\d,.]*|\d[\d,.]*\s*(?:USD|GBP|EUR|dollars?|pounds?|euros?))\b/iu ] as const
const COMMON_TIMELINE_MENTION = [ /\b(?:timeline|milestones?|deadline|due date|launch date|delivery date)\b/iu ] as const
const COMMON_BUDGET_VAGUE: readonly VagueTermCategory[] = ['open-commitment']
const COMMON_TIMELINE_VAGUE: readonly VagueTermCategory[] = ['relative-time']
const COMMON_TIMELINE_CONFLICT: readonly ContradictionCategory[] = ['deadline']
const COMMON_FEATURE_CONFLICT: readonly ContradictionCategory[] = ['feature']

/** Defaults are project-specific and can be replaced or selectively configured by callers. */
export const DEFAULT_CHECKLIST_TEMPLATES: ChecklistTemplates = {
  website: [
    {
      key: 'project-scope',
      label: 'Project scope',
      applicablePatterns: COMMON_SCOPE_MENTION,
      mentionPatterns: COMMON_SCOPE_MENTION,
      clearPatterns: COMMON_SCOPE_CLEAR,
    },
    {
      key: 'platform',
      label: 'Platform and technology',
      candidateCategories: ['platform'],
      mentionPatterns: [/\bplatforms?\b/iu],
    },
    {
      key: 'pages-and-count',
      label: 'Required pages and page count',
      candidateCategories: ['quantity'],
      candidateKeywords: ['page'],
      mentionPatterns: [/\bpages?\b/iu],
      contradictionCategories: ['quantity'],
      vagueCategories: ['relative-quantity'],
    },
    {
      key: 'features-integrations',
      label: 'Features and integrations',
      candidateCategories: ['feature'],
      mentionPatterns: [/\b(?:features?|integrations?)\b/iu],
      contradictionCategories: COMMON_FEATURE_CONFLICT,
    },
    {
      key: 'design-brand',
      label: 'Design preferences and brand guidelines',
      candidateCategories: ['deliverable'],
      candidateKeywords: ['design system', 'logo'],
      vagueCategories: ['subjective-style', 'ambiguous-reference'],
      mentionPatterns: [/\b(?:design|brand|style|visuals?|guidelines?)\b/iu],
      clearPatterns: [/\b(?:brand guidelines|design specifications?)\b/iu],
    },
    {
      key: 'content-ownership',
      label: 'Content and image ownership',
      notApplicablePatterns: [/\b(?:fix|repair)\s+(?:my|our|the)\s+website\b/iu],
      candidateCategories: ['responsibility'],
      candidateKeywords: ['content', 'copy', 'image', 'photo', 'asset'],
      mentionPatterns: [/\b(?:content|copy|images?|photos?|assets?)\b/iu],
    },
    {
      key: 'domain-hosting',
      label: 'Domain and hosting',
      mentionPatterns: [/\b(?:domain|hosting|hosted|deployment|deploy|AWS|Azure|Google Cloud)\b/iu],
      clearPatterns: [ /\b(?:domain name is|domain is)\s+[\p{L}\p{N}.-]+|\b(?:hosted on|hosting provided by|deploy(?:ed)? to)\s+(?:AWS|Azure|Google Cloud|Firebase|Supabase)\b/iu ],
    },
    {
      key: 'responsive-mobile',
      label: 'Responsive and mobile expectations',
      mentionPatterns: [/\b(?:responsive|mobile-friendly|mobile version|mobile devices?)\b/iu],
      clearPatterns: [/\b(?:responsive|mobile-friendly)\s+(?:design|layout|website|pages?)\b/iu],
    },
    {
      key: 'timeline-milestones',
      label: 'Timeline and milestones',
      candidateCategories: ['timeline'],
      vagueCategories: COMMON_TIMELINE_VAGUE,
      contradictionCategories: COMMON_TIMELINE_CONFLICT,
      mentionPatterns: COMMON_TIMELINE_MENTION,
    },
    {
      key: 'budget',
      label: 'Budget',
      vagueCategories: COMMON_BUDGET_VAGUE,
      mentionPatterns: COMMON_BUDGET_MENTION,
      clearPatterns: COMMON_BUDGET_CLEAR,
    },
    {
      key: 'definition-of-done',
      label: 'Definition of done',
      mentionPatterns: COMMON_DONE_PATTERNS,
      clearPatterns: [ /\b(?:acceptance criteria|success criteria)\s+(?:are|include|require)\b/iu, /\bdone when\s+\S+/iu ],
    },
  ],
  'mobile-application': [
    {
      key: 'project-scope',
      label: 'Project scope',
      mentionPatterns: COMMON_SCOPE_MENTION,
      clearPatterns: COMMON_SCOPE_CLEAR,
    },
    {
      key: 'platform',
      label: 'Platform and technology',
      candidateCategories: ['platform'],
      mentionPatterns: [/\bplatforms?\b/iu],
    },
    {
      key: 'target-platforms',
      label: 'Target platforms',
      candidateCategories: ['platform'],
      candidateKeywords: ['ios', 'android'],
      mentionPatterns: [/\b(?:target platforms?|ios|android)\b/iu],
    },
    {
      key: 'core-features',
      label: 'Core features',
      candidateCategories: ['feature'],
      contradictionCategories: COMMON_FEATURE_CONFLICT,
      mentionPatterns: [/\bcore features?\b/iu],
    },
    {
      key: 'user-roles',
      label: 'User roles',
      mentionPatterns: [/\b(?:user roles?|users?|admins?|customers?|members?|permissions?)\b/iu],
      clearPatterns: [/\b(?:roles?|permissions?)\s+(?:include|are|will be)\s+\w+/iu, /\b(?:admin|customer|member) users?\b/iu],
    },
    {
      key: 'backend-integrations',
      label: 'Backend and integrations',
      candidateCategories: ['feature', 'platform', 'deliverable'],
      candidateKeywords: ['api', 'backend', 'database', 'integration', 'firebase', 'supabase'],
      mentionPatterns: [/\b(?:backend|api|database|integrations?)\b/iu],
      clearPatterns: [/\b(?:integrates? with|connected to|backend uses|database is)\b/iu],
    },
    {
      key: 'design-expectations',
      label: 'Design expectations',
      vagueCategories: ['subjective-style', 'ambiguous-reference'],
      mentionPatterns: [/\b(?:design|brand|style|interface|visuals?)\b/iu],
      clearPatterns: [/\b(?:brand guidelines|design specifications?)\b/iu],
    },
    {
      key: 'content-ownership',
      label: 'Content ownership',
      candidateCategories: ['responsibility'],
      candidateKeywords: ['content', 'copy', 'image', 'asset'],
      mentionPatterns: [/\b(?:content|copy|images?|assets?)\b/iu],
    },
    {
      key: 'timeline',
      label: 'Timeline',
      candidateCategories: ['timeline'],
      vagueCategories: COMMON_TIMELINE_VAGUE,
      contradictionCategories: COMMON_TIMELINE_CONFLICT,
      mentionPatterns: COMMON_TIMELINE_MENTION,
    },
    {
      key: 'budget',
      label: 'Budget',
      vagueCategories: COMMON_BUDGET_VAGUE,
      mentionPatterns: COMMON_BUDGET_MENTION,
      clearPatterns: COMMON_BUDGET_CLEAR,
    },
    {
      key: 'definition-of-done',
      label: 'Definition of done',
      mentionPatterns: COMMON_DONE_PATTERNS,
      clearPatterns: [ /\b(?:acceptance criteria|success criteria)\s+(?:are|include|require)\b/iu, /\bdone when\s+\S+/iu ],
    },
  ],
  'web-application': [
    {
      key: 'project-scope',
      label: 'Project scope',
      mentionPatterns: COMMON_SCOPE_MENTION,
      clearPatterns: COMMON_SCOPE_CLEAR,
    },
    {
      key: 'platform',
      label: 'Platform and technology',
      candidateCategories: ['platform'],
      mentionPatterns: [/\bplatforms?\b/iu],
    },
    {
      key: 'design-expectations',
      label: 'Design expectations',
      vagueCategories: ['subjective-style', 'ambiguous-reference'],
      mentionPatterns: [/\b(?:design|brand|style|visuals?)\b/iu],
      clearPatterns: [/\b(?:brand guidelines|design specifications?)\b/iu],
    },
    {
      key: 'user-roles-permissions',
      label: 'User roles and permissions',
      mentionPatterns: [/\b(?:user roles?|users?|admins?|customers?|members?|permissions?)\b/iu],
      clearPatterns: [/\b(?:roles?|permissions?)\s+(?:include|are|will be)\s+\w+/iu, /\b(?:admin|customer|member) users?\b/iu],
    },
    {
      key: 'core-workflows',
      label: 'Core workflows',
      mentionPatterns: [/\b(?:workflows?|user journeys?|process steps?)\b/iu],
      clearPatterns: [/\b(?:workflow|process)\s+(?:is|includes?|starts?|begins?)\b/iu],
    },
    {
      key: 'required-features',
      label: 'Required features',
      candidateCategories: ['feature'],
      contradictionCategories: COMMON_FEATURE_CONFLICT,
      mentionPatterns: [/\bfeatures?\b/iu],
    },
    {
      key: 'data-integrations',
      label: 'Data sources and integrations',
      candidateCategories: ['feature', 'platform', 'deliverable'],
      candidateKeywords: ['api', 'database', 'integration', 'firebase', 'supabase'],
      mentionPatterns: [/\b(?:data(?:\s+source)?|database|api|integrations?)\b/iu],
      clearPatterns: [/\b(?:data comes from|integrates? with|connected to|database is)\b/iu],
    },
    {
      key: 'hosting-deployment',
      label: 'Hosting and deployment',
      candidateCategories: ['platform'],
      candidateKeywords: ['aws', 'azure', 'google cloud', 'firebase', 'supabase'],
      mentionPatterns: [/\b(?:hosting|deployment|deploy|hosted)\b/iu],
      clearPatterns: [/\b(?:hosted on|deploy(?:ed)? to|hosting provided by)\b/iu],
    },
    {
      key: 'security-expectations',
      label: 'Security expectations',
      vagueCategories: ['quality-expectation'],
      mentionPatterns: [/\bsecurity\b/iu],
      clearPatterns: [/\b(?:security requirements?|encryption|access controls?|security standards?)\b/iu],
    },
    {
      key: 'timeline',
      label: 'Timeline',
      candidateCategories: ['timeline'],
      vagueCategories: COMMON_TIMELINE_VAGUE,
      contradictionCategories: COMMON_TIMELINE_CONFLICT,
      mentionPatterns: COMMON_TIMELINE_MENTION,
    },
    {
      key: 'budget',
      label: 'Budget',
      vagueCategories: COMMON_BUDGET_VAGUE,
      mentionPatterns: COMMON_BUDGET_MENTION,
      clearPatterns: COMMON_BUDGET_CLEAR,
    },
    {
      key: 'definition-of-done',
      label: 'Definition of done',
      mentionPatterns: COMMON_DONE_PATTERNS,
      clearPatterns: [ /\b(?:acceptance criteria|success criteria)\s+(?:are|include|require)\b/iu, /\bdone when\s+\S+/iu ],
    },
  ],
  'general-software': [
    {
      key: 'project-scope',
      label: 'Project scope',
      mentionPatterns: COMMON_SCOPE_MENTION,
      clearPatterns: COMMON_SCOPE_CLEAR,
    },
    {
      key: 'platform',
      label: 'Platform and technology',
      candidateCategories: ['platform'],
      mentionPatterns: [/\bplatforms?\b/iu],
    },
    {
      key: 'design-expectations',
      label: 'Design expectations',
      vagueCategories: ['subjective-style', 'ambiguous-reference'],
      mentionPatterns: [/\b(?:design|brand|style|visuals?)\b/iu],
      clearPatterns: [/\b(?:brand guidelines|design specifications?)\b/iu],
    },
    {
      key: 'objective-scope',
      label: 'Objective and scope',
      mentionPatterns: [/\b(?:objective|goal|scope|purpose)\b/iu],
      clearPatterns: [/\b(?:objective|goal|purpose)\s+(?:is|:|=)\s+\S+/iu],
    },
    {
      key: 'main-deliverables',
      label: 'Main deliverables',
      candidateCategories: ['deliverable'],
      mentionPatterns: [/\bdeliverables?\b/iu],
    },
    {
      key: 'required-functionality',
      label: 'Required functionality',
      candidateCategories: ['feature'],
      vagueCategories: ['ambiguous-reference'],
      contradictionCategories: COMMON_FEATURE_CONFLICT,
      mentionPatterns: [/\b(?:functionality|features?)\b/iu],
    },
    {
      key: 'users-responsibilities',
      label: 'Users and responsibilities',
      candidateCategories: ['responsibility'],
      mentionPatterns: [/\b(?:users?|roles?|responsibilities|client|developer)\b/iu],
      clearPatterns: [/\b(?:client|developer|team|users?)\s+(?:will|must|should|are responsible for)\b/iu],
    },
    {
      key: 'integrations-dependencies',
      label: 'Integrations and dependencies',
      candidateCategories: ['feature', 'platform', 'deliverable'],
      candidateKeywords: ['api', 'integration', 'database', 'dependency', 'depends'],
      mentionPatterns: [/\b(?:integrations?|dependencies|depends on|third-party)\b/iu],
    },
    {
      key: 'timeline',
      label: 'Timeline',
      candidateCategories: ['timeline'],
      vagueCategories: COMMON_TIMELINE_VAGUE,
      contradictionCategories: COMMON_TIMELINE_CONFLICT,
      mentionPatterns: COMMON_TIMELINE_MENTION,
    },
    {
      key: 'budget',
      label: 'Budget',
      vagueCategories: COMMON_BUDGET_VAGUE,
      mentionPatterns: COMMON_BUDGET_MENTION,
      clearPatterns: COMMON_BUDGET_CLEAR,
    },
    {
      key: 'acceptance-criteria',
      label: 'Acceptance criteria',
      mentionPatterns: COMMON_DONE_PATTERNS,
      clearPatterns: [ /\b(?:acceptance criteria|success criteria)\s+(?:are|include|require)\b/iu, /\bdone when\s+\S+/iu ],
    },
  ],
  unknown: [
    {
      key: 'project-scope',
      label: 'Project scope',
      applicablePatterns: COMMON_SCOPE_MENTION,
      mentionPatterns: COMMON_SCOPE_MENTION,
      clearPatterns: COMMON_SCOPE_CLEAR,
    },
    {
      key: 'budget',
      label: 'Budget',
      vagueCategories: COMMON_BUDGET_VAGUE,
      mentionPatterns: COMMON_BUDGET_MENTION,
      clearPatterns: COMMON_BUDGET_CLEAR,
    },
    {
      key: 'design-style',
      label: 'Style and design expectations',
      applicablePatterns: [/\b(?:design|brand|style|visuals?|modern|simple|clean|beautiful|professional)\b/iu],
      vagueCategories: ['subjective-style', 'ambiguous-reference'],
      mentionPatterns: [/\b(?:design|brand|style|visuals?)\b/iu],
    },
    {
      key: 'definition-of-done',
      label: 'Definition of done',
      mentionPatterns: COMMON_DONE_PATTERNS,
      clearPatterns: [ /\b(?:acceptance criteria|success criteria)\s+(?:are|include|require)\b/iu, /\bdone when\s+\S+/iu ],
    },
  ],
}

/** Classifies only the project type, conservatively using explicit source wording. */
export function detectProjectType(originalRequest: string): ProjectType {
  const normalized = originalRequest.toLocaleLowerCase('en-US')
  const candidates = extractCandidates(originalRequest)
  const mobile = /\bmobile\s+(?:app|application)\b|\b(?:ios|android)\s+app\b/iu.test(originalRequest) ||
    candidates.some((candidate) => candidate.category === 'deliverable' && /\bmobile\s+app/iu.test(candidate.statement))
  const webApplication = /\bweb\s+(?:app|application)\b|\bdashboard\b/iu.test(normalized) ||
    candidates.some((candidate) => candidate.category === 'deliverable' && /\b(?:web app|dashboard)\b/iu.test(candidate.statement))
  const website = /\b(?:website|web site|site|landing page|online store|e-?commerce site|e-?commerce store)\b/iu.test(normalized)

  const detectedTypes = [mobile, webApplication, website].filter(Boolean).length
  if (detectedTypes > 1) return 'general-software'
  if (mobile) return 'mobile-application'
  if (webApplication) return 'web-application'
  if (website) return 'website'
  if (/\b(?:software|system|api|application|app)\b/iu.test(normalized)) return 'general-software'
  return 'unknown'
}

/** Evaluates the selected project checklist without creating Requirement objects. */
export function evaluateChecklistDecisions(
  originalRequest: string,
  projectType: ProjectType,
  candidates: readonly ExtractionCandidate[],
  vaguePhrases: readonly VagueTermDetection[],
  contradictions: readonly PotentialContradiction[],
  templates: ChecklistTemplates = DEFAULT_CHECKLIST_TEMPLATES,
): ChecklistDecision[] {
  const selectedTemplates = templates[projectType] ?? []
  const decisions: ChecklistDecision[] = []
  const seenKeys = new Set<string>()

  for (const template of selectedTemplates) {
    if (seenKeys.has(template.key)) continue
    if (template.applicablePatterns && !findPatternEvidence(originalRequest, template.applicablePatterns).length) continue
    if (template.notApplicablePatterns && findPatternEvidence(originalRequest, template.notApplicablePatterns).length > 0) continue
    seenKeys.add(template.key)
    const decision = evaluateDecision(
      template,
      originalRequest,
      candidates,
      vaguePhrases,
      contradictions,
    )
    decisions.push(decision)
  }

  return decisions
}

function evaluateDecision(
  template: ChecklistDecisionTemplate,
  originalRequest: string,
  candidates: readonly ExtractionCandidate[],
  vaguePhrases: readonly VagueTermDetection[],
  contradictions: readonly PotentialContradiction[],
): ChecklistDecision {
  const conflicts = contradictions
    .filter((conflict) => template.contradictionCategories?.includes(conflict.category))
    .flatMap((conflict) => {
      const statementsMatch =
        conflict.first.statement === conflict.first.evidence.quote &&
        conflict.second.statement === conflict.second.evidence.quote
      const evidence = [conflict.first.evidence, conflict.second.evidence]
      return statementsMatch && evidence.every((item) => validateEvidence(item, originalRequest).valid)
        ? evidence
        : []
    })
  const vagueEvidence = vaguePhrases
    .filter((detection) => template.vagueCategories?.includes(detection.category))
    .filter((detection) =>
      detection.phrase === detection.evidence.quote &&
      detection.start === detection.evidence.start &&
      detection.end === detection.evidence.end,
    )
    .map((detection) => detection.evidence)
    .filter((item) => validateEvidence(item, originalRequest).valid)
  const mentionEvidence = findPatternEvidence(originalRequest, template.mentionPatterns)
  const clearEvidence = findPatternEvidence(originalRequest, template.clearPatterns)
  const candidateEvidence = candidates
    .filter((candidate) => template.candidateCategories?.includes(candidate.category))
    .filter((candidate) => matchesKeywords(candidate.statement, template.candidateKeywords))
    .filter((candidate) => candidate.statement === candidate.evidence.quote)
    .map((candidate) => candidate.evidence)
    .filter((item) => validateEvidence(item, originalRequest).valid)

  const conflictEvidence = asEvidencePair(uniqueEvidence(conflicts))
  if (conflictEvidence) {
    return {
      key: template.key,
      label: template.label,
      status: 'potentially-conflicting',
      evidence: conflictEvidence,
      explanation: 'Source statements may conflict; human review is required.',
    }
  }

  const vagueEvidenceTuple = asNonEmptyEvidence(uniqueEvidence(vagueEvidence))
  if (vagueEvidenceTuple) {
    return {
      key: template.key,
      label: template.label,
      status: 'mentioned-but-unclear',
      evidence: vagueEvidenceTuple,
      explanation: 'The request mentions this decision but leaves its details unclear.',
    }
  }

  const addressedEvidenceTuple = asNonEmptyEvidence(uniqueEvidence([...clearEvidence, ...candidateEvidence]))
  if (addressedEvidenceTuple) {
    return {
      key: template.key,
      label: template.label,
      status: 'addressed-clearly',
      evidence: addressedEvidenceTuple,
      explanation: 'Explicit source wording addresses this decision.',
    }
  }

  const mentionEvidenceTuple = asNonEmptyEvidence(uniqueEvidence(mentionEvidence))
  if (mentionEvidenceTuple) {
    return {
      key: template.key,
      label: template.label,
      status: 'mentioned-but-unclear',
      evidence: mentionEvidenceTuple,
      explanation: 'The request mentions this decision but leaves its details unclear.',
    }
  }

  return {
    key: template.key,
    label: template.label,
    status: 'missing',
    evidence: [],
    explanation: 'No relevant source wording was found for this checklist decision.',
  }
}

function asNonEmptyEvidence(evidence: readonly Evidence[]): [Evidence, ...Evidence[]] | undefined {
  const first = evidence[0]
  return first ? [first, ...evidence.slice(1)] : undefined
}

function asEvidencePair(evidence: readonly Evidence[]): [Evidence, Evidence, ...Evidence[]] | undefined {
  const first = evidence[0]
  const second = evidence[1]
  return first && second ? [first, second, ...evidence.slice(2)] : undefined
}

function findPatternEvidence(
  originalRequest: string,
  patterns: readonly RegExp[] | undefined,
): Evidence[] {
  if (!patterns) return []
  const segments = segmentRequest(originalRequest)
  const evidence: Evidence[] = []

  for (const pattern of patterns) {
    const flags = `${pattern.flags.replace(/[gy]/gu, '')}g`
    const matcher = new RegExp(pattern.source, flags)
    for (const match of originalRequest.matchAll(matcher)) {
      const start = match.index
      const quote = match[0]
      const end = start + quote.length
      const segment = segments.find((item) => start >= item.start && end <= item.end)
      if (!segment) continue
      const item: Evidence = { quote, start, end, sourceReference: segment.id }
      if (validateEvidence(item, originalRequest).valid) evidence.push(item)
    }
  }
  return uniqueEvidence(evidence)
}

function matchesKeywords(statement: string, keywords: readonly string[] | undefined): boolean {
  if (!keywords || keywords.length === 0) return true
  const lowerStatement = statement.toLocaleLowerCase('en-US')
  return keywords.some((keyword) => lowerStatement.includes(keyword.toLocaleLowerCase('en-US')))
}

function uniqueEvidence(evidence: readonly Evidence[]): Evidence[] {
  const unique: Evidence[] = []
  const seen = new Set<string>()
  for (const item of evidence) {
    const key = `${item.start}\u0000${item.end}\u0000${item.quote}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(item)
  }
  return unique
}
