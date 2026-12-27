import type { ChecklistDecision, ProjectType } from './checklists.ts'
import type { PotentialContradiction } from './contradictions.ts'
import type { ExtractionCandidate } from './extractors.ts'
import type { VagueTermDetection } from './vagueTerms.ts'
import type { Evidence } from './types.ts'

export type QuestionPriority = 'must' | 'should' | 'nice-to-have'

export interface GeneratedClientQuestion {
  id: string
  question: string
  priority: QuestionPriority
  relatedDecisionId: string
  reason: string
  evidenceReferences: Evidence[]
  relatedCandidateIds: string[]
  editable: true
}

export type QuestionPriorityConfig = Readonly<
  Partial<Record<ProjectType, Readonly<Partial<Record<string, QuestionPriority>>>>>
>

export const DEFAULT_QUESTION_PRIORITIES: QuestionPriorityConfig = {
  website: {
    'pages-and-count': 'must',
    'features-integrations': 'must',
    'design-brand': 'should',
    'content-ownership': 'should',
    'domain-hosting': 'should',
    'responsive-mobile': 'should',
    'timeline-milestones': 'must',
    budget: 'should',
    'definition-of-done': 'must',
  },
  'mobile-application': {
    'target-platforms': 'must',
    'core-features': 'must',
    'user-roles': 'should',
    'backend-integrations': 'must',
    'design-expectations': 'should',
    'content-ownership': 'should',
    timeline: 'must',
    budget: 'should',
    'definition-of-done': 'must',
  },
  'web-application': {
    'user-roles-permissions': 'must',
    'core-workflows': 'must',
    'required-features': 'must',
    'data-integrations': 'must',
    'hosting-deployment': 'should',
    'security-expectations': 'must',
    timeline: 'must',
    budget: 'should',
    'definition-of-done': 'must',
  },
  'general-software': {
    'objective-scope': 'must',
    'main-deliverables': 'must',
    'required-functionality': 'must',
    'users-responsibilities': 'should',
    'integrations-dependencies': 'should',
    timeline: 'must',
    budget: 'should',
    'acceptance-criteria': 'must',
  },
  unknown: {
    'project-scope': 'must',
    budget: 'should',
    'definition-of-done': 'must',
  },
}

const QUESTION_TEXT: Readonly<Record<string, string>> = {
  'pages-and-count': 'Which pages are required, and what page count should the brief specify?',
  'features-integrations': 'Which features and integrations are required for the project?',
  'design-brand': 'What design preferences or brand guidelines should the project follow?',
  'content-ownership': 'Who will provide and approve the content and images?',
  'domain-hosting': 'What domain and hosting arrangements should be used?',
  'responsive-mobile': 'What responsive behavior should the website support?',
  'timeline-milestones': 'What target dates or milestones should the project follow?',
  timeline: 'What target dates or milestones should the project follow?',
  budget: 'What budget range should the project plan around?',
  'definition-of-done': 'What criteria will define completion and acceptance?',
  'target-platforms': 'Which platforms should the mobile application support?',
  'core-features': 'Which core features should the application include?',
  'user-roles': 'Which user roles and permissions should the application support?',
  'user-roles-permissions': 'Which user roles and permissions should the application support?',
  'backend-integrations': 'Which backend services and integrations are required?',
  'design-expectations': 'What design preferences or brand guidelines should the application follow?',
  'core-workflows': 'Which core workflows should the application support?',
  'required-features': 'Which features are required for the application?',
  'data-integrations': 'Which data sources and integrations should the application use?',
  'hosting-deployment': 'Where should the application be hosted and deployed?',
  'security-expectations': 'What security requirements should the application meet?',
  'objective-scope': 'What objective and scope should the project meet?',
  'main-deliverables': 'What deliverables should the project include?',
  'required-functionality': 'What functionality is required for the project?',
  'users-responsibilities': 'Which users are involved, and who is responsible for each task?',
  'integrations-dependencies': 'Which integrations or dependencies are required?',
  'acceptance-criteria': 'What criteria will define completion and acceptance?',
  platform: 'Which platform or technology should the project use?',
  'payment-gateway-methods': 'Which payment gateway and payment methods should be supported?',
  'catalog-inventory': 'How many products, variants, and inventory tracking rules are required?',
  'shipping-tax': 'What shipping providers, delivery zones, and tax/GST rules apply?',
  'order-returns-policy': 'What cancellation, refund, and return policy should apply?',
  'auth-tenancy': 'Which authentication method and tenant/workspace isolation model are required?',
  'billing-plans': 'Which subscription tiers, free trials, and billing intervals should be supported?',
  'onboarding-roles': 'What onboarding flow and role-based permissions should team members have?',
  'sla-uptime': 'What uptime target, backup cadence, and support expectations apply?',
  'project-showcase-structure': 'How should portfolio projects, galleries, or case studies be organized?',
  'media-assets': 'Who will supply high-resolution media assets, and what formats are required?',
  'contact-inquiry': 'How should prospective clients reach out or book a consultation?',
  'cms-updates': 'Do you need a CMS or self-serve workflow to update portfolio items?',
  'event-date-venue': 'What are the confirmed event date, timezone, and venue or streaming details?',
  'registration-ticketing': 'Should attendees register for free or purchase paid tickets/passes?',
  'capacity-rsvp': 'What is the maximum attendee capacity, and is a waitlist required?',
  'schedule-speakers': 'What agenda, session tracks, or speaker profiles should be displayed?',
}

const DEFAULT_DOMAIN_QUESTION_PRIORITIES: Readonly<Record<string, QuestionPriority>> = {
  'payment-gateway-methods': 'must',
  'catalog-inventory': 'must',
  'shipping-tax': 'must',
  'order-returns-policy': 'should',
  'auth-tenancy': 'must',
  'billing-plans': 'must',
  'onboarding-roles': 'should',
  'sla-uptime': 'should',
  'project-showcase-structure': 'should',
  'media-assets': 'must',
  'contact-inquiry': 'should',
  'cms-updates': 'should',
  'event-date-venue': 'must',
  'registration-ticketing': 'must',
  'capacity-rsvp': 'must',
  'schedule-speakers': 'should',
}

/** Generates editable questions only for checklist decisions that remain unresolved. */
export function generateClientQuestions(
  projectType: ProjectType,
  decisions: readonly ChecklistDecision[],
  extractedRequirements: readonly ExtractionCandidate[],
  vaguePhrases: readonly VagueTermDetection[],
  contradictions: readonly PotentialContradiction[],
  priorityConfig: QuestionPriorityConfig = DEFAULT_QUESTION_PRIORITIES,
): GeneratedClientQuestion[] {
  const questions: GeneratedClientQuestion[] = []
  const seenDecisions = new Set<string>()
  const seenQuestionTexts = new Set<string>()

  for (const decision of decisions) {
    if (decision.status === 'addressed-clearly' || seenDecisions.has(decision.key)) continue

    const contradiction = findRelatedContradiction(decision, contradictions)
    const vaguePhrase = findRelatedVaguePhrase(decision, vaguePhrases)
    const question = buildQuestion(decision, contradiction, vaguePhrase)
    const normalizedQuestion = question.toLocaleLowerCase('en-US').replace(/\s+/gu, ' ').trim()
    if (seenQuestionTexts.has(normalizedQuestion)) continue

    seenDecisions.add(decision.key)
    seenQuestionTexts.add(normalizedQuestion)
    const evidenceReferences = uniqueEvidence(decision.evidence)
    const relatedCandidateIds = extractedRequirements
      .filter((candidate) => evidenceReferences.some((evidence) => evidenceOverlaps(evidence, candidate.evidence)))
      .map((candidate) => candidate.id)

    questions.push({
      id: `question-${questions.length + 1}`,
      question,
      priority: priorityConfig[projectType]?.[decision.key] ??
        DEFAULT_QUESTION_PRIORITIES[projectType]?.[decision.key] ??
        DEFAULT_DOMAIN_QUESTION_PRIORITIES[decision.key] ?? 'should',
      relatedDecisionId: decision.key,
      reason: reasonForQuestion(decision, contradiction, vaguePhrase),
      evidenceReferences,
      relatedCandidateIds: [...new Set(relatedCandidateIds)],
      editable: true,
    })
  }

  return questions
}

function buildQuestion(
  decision: ChecklistDecision,
  contradiction: PotentialContradiction | undefined,
  vaguePhrase: VagueTermDetection | undefined,
): string {
  if (decision.status === 'potentially-conflicting') {
    if (contradiction?.category === 'deadline') {
      return `Which date should the brief use for the ${decision.label.toLocaleLowerCase('en-US')}?`
    }
    if (contradiction?.category === 'quantity') {
      return `Which quantity should the brief use for the ${decision.label.toLocaleLowerCase('en-US')}?`
    }
    if (contradiction?.category === 'platform') {
      return `Which platform should the brief use for the ${decision.label.toLocaleLowerCase('en-US')}?`
    }
    if (contradiction?.category === 'feature') {
      return `How should the conflicting instructions about ${decision.label.toLocaleLowerCase('en-US')} be resolved?`
    }
    if (contradiction?.category === 'budget') {
      return 'Which budget range should the brief use?'
    }
    return `Which instruction should the brief follow for ${decision.label.toLocaleLowerCase('en-US')}?`
  }

  if (vaguePhrase) return questionForVaguePhrase(vaguePhrase)
  return QUESTION_TEXT[decision.key] ?? `What should be specified for ${decision.label.toLocaleLowerCase('en-US')}?`
}

function questionForVaguePhrase(detection: VagueTermDetection): string {
  const phrase = `“${detection.phrase}”`
  switch (detection.category) {
    case 'subjective-style':
      return `What specific design qualities should ${phrase} describe?`
    case 'relative-quantity':
      return `What specific quantity should replace ${phrase}?`
    case 'relative-time':
      return `What target date or duration should replace ${phrase}?`
    case 'quality-expectation':
      return `What measurable criteria should define ${phrase}?`
    case 'ambiguous-reference':
      return `Which qualities from ${phrase} should the project follow?`
    case 'open-commitment':
      return `What specific limit or commitment should replace ${phrase}?`
  }
}

function reasonForQuestion(
  decision: ChecklistDecision,
  contradiction: PotentialContradiction | undefined,
  vaguePhrase: VagueTermDetection | undefined,
): string {
  if (contradiction) return contradiction.explanation
  if (vaguePhrase) return vaguePhrase.reason
  return decision.explanation
}

function findRelatedVaguePhrase(
  decision: ChecklistDecision,
  vaguePhrases: readonly VagueTermDetection[],
): VagueTermDetection | undefined {
  return vaguePhrases.find((detection) =>
    decision.evidence.some((evidence) => evidenceOverlaps(evidence, detection.evidence)),
  )
}

function findRelatedContradiction(
  decision: ChecklistDecision,
  contradictions: readonly PotentialContradiction[],
): PotentialContradiction | undefined {
  if (decision.status !== 'potentially-conflicting') return undefined
  return contradictions.find((contradiction) =>
    decision.evidence.some((evidence) =>
      evidenceOverlaps(evidence, contradiction.first.evidence) ||
      evidenceOverlaps(evidence, contradiction.second.evidence),
    ),
  )
}

function evidenceOverlaps(first: Evidence, second: Evidence): boolean {
  if (first.start === second.start && first.end === second.end) return true
  return first.start < second.end && second.start < first.end
}

function uniqueEvidence(evidence: readonly Evidence[]): Evidence[] {
  const result: Evidence[] = []
  const seen = new Set<string>()
  for (const item of evidence) {
    const key = `${item.start}\u0000${item.end}\u0000${item.quote}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(item)
  }
  return result
}
