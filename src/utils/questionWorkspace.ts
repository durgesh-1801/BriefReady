import type { Evidence } from '../engine/types.ts'
import type { GeneratedClientQuestion, QuestionPriority } from '../engine/questionGenerator.ts'

export const QUESTION_PRIORITY_ORDER: readonly QuestionPriority[] = ['must', 'should', 'nice-to-have']

export interface WorkspaceQuestion {
  id: string
  origin: 'engine' | 'user'
  originalQuestion: string | null
  wording: string
  priority: QuestionPriority
  originalPriority: QuestionPriority | null
  relatedDecisionId: string | null
  reason: string
  evidenceReferences: Evidence[]
  resolved: boolean
  wordingEdited: boolean
  priorityEdited: boolean
}

export interface QuestionWorkspace {
  items: WorkspaceQuestion[]
  nextUserQuestionId: number
}

export interface QuestionPriorityGroup {
  priority: QuestionPriority
  questions: WorkspaceQuestion[]
}

export function groupQuestionsByPriority(workspace: QuestionWorkspace): QuestionPriorityGroup[] {
  return QUESTION_PRIORITY_ORDER.flatMap((priority) => {
    const questions = workspace.items.filter((question) => question.priority === priority)
    return questions.length > 0 ? [{ priority, questions }] : []
  })
}

export function createQuestionWorkspace(generatedQuestions: readonly GeneratedClientQuestion[]): QuestionWorkspace {
  return {
    nextUserQuestionId: 1,
    items: generatedQuestions.map((question) => ({
      id: `engine-${question.id}`,
      origin: 'engine',
      originalQuestion: question.question,
      wording: question.question,
      priority: question.priority,
      originalPriority: question.priority,
      relatedDecisionId: question.relatedDecisionId,
      reason: question.reason,
      evidenceReferences: question.evidenceReferences.map((evidence) => ({ ...evidence })),
      resolved: false,
      wordingEdited: false,
      priorityEdited: false,
    })),
  }
}

export function editWorkspaceQuestion(
  workspace: QuestionWorkspace,
  questionId: string,
  wording: string,
): QuestionWorkspace {
  const normalizedWording = normalizeQuestion(wording)
  const duplicate = workspace.items.some((item) => item.id !== questionId && normalizeQuestion(item.wording) === normalizedWording)
  if (duplicate) return workspace
  return {
    ...workspace,
    items: workspace.items.map((item) => item.id === questionId ? {
      ...item,
      wording,
      wordingEdited: item.origin === 'engine' && wording !== item.originalQuestion,
    } : item),
  }
}

export function changeWorkspaceQuestionPriority(
  workspace: QuestionWorkspace,
  questionId: string,
  priority: QuestionPriority,
): QuestionWorkspace {
  return {
    ...workspace,
    items: workspace.items.map((item) => item.id === questionId ? {
      ...item,
      priority,
      priorityEdited: item.origin === 'engine' && priority !== item.originalPriority,
    } : item),
  }
}

export function toggleWorkspaceQuestionResolved(workspace: QuestionWorkspace, questionId: string): QuestionWorkspace {
  return {
    ...workspace,
    items: workspace.items.map((item) => item.id === questionId ? { ...item, resolved: !item.resolved } : item),
  }
}

export function addUserQuestion(
  workspace: QuestionWorkspace,
  wording: string,
  priority: QuestionPriority,
): QuestionWorkspace {
  const normalizedWording = normalizeQuestion(wording)
  if (!normalizedWording || workspace.items.some((item) => normalizeQuestion(item.wording) === normalizedWording)) return workspace
  const id = `user-question-${workspace.nextUserQuestionId}`
  return {
    nextUserQuestionId: workspace.nextUserQuestionId + 1,
    items: [...workspace.items, {
      id,
      origin: 'user',
      originalQuestion: null,
      wording,
      priority,
      originalPriority: null,
      relatedDecisionId: null,
      reason: 'Added by you; this question was not generated from the analysis.',
      evidenceReferences: [],
      resolved: false,
      wordingEdited: false,
      priorityEdited: false,
    }],
  }
}

export function removeUserQuestion(workspace: QuestionWorkspace, questionId: string): QuestionWorkspace {
  return {
    ...workspace,
    items: workspace.items.filter((item) => item.id !== questionId || item.origin !== 'user'),
  }
}

export function resetGeneratedQuestionWording(workspace: QuestionWorkspace, questionId: string): QuestionWorkspace {
  return {
    ...workspace,
    items: workspace.items.map((item) => item.id === questionId && item.origin === 'engine'
      ? { ...item, wording: item.originalQuestion ?? item.wording, wordingEdited: false }
      : item),
  }
}

function normalizeQuestion(question: string): string {
  return question.toLocaleLowerCase('en-US').replace(/\s+/gu, ' ').trim()
}

