import {
  computeClarificationReadiness,
  isValidClarificationTimestamp,
  MAX_CLARIFICATION_ANSWER_LENGTH,
  MAX_CLARIFICATION_AUTHOR_LENGTH,
  normalizeClarifications,
} from '../engine/analyzeRequest.ts'
import type { AnalysisContext, AnalysisResult, Classification, ClientClarification } from '../engine/types.ts'
import type { WorkspacePage } from '../components/AppShell.tsx'
import {
  addUserBriefNote,
  createEditableBrief,
  createGeneratedBrief,
  editBriefSection,
  editBriefTitle,
  editUserBriefNote,
  removeUserBriefNote,
  resetEditableBrief,
  type EditableBriefDocument,
  type GeneratedBriefDocument,
} from './briefDocument.ts'
import {
  addUserChecklistItem,
  createDeliverablesChecklist,
  editUserChecklistItem,
  removeUserChecklistItem,
  setChecklistItemNote,
  toggleChecklistItem,
  type DeliverablesChecklist,
} from './deliverablesChecklist.ts'
import type { QuestionPriority, GeneratedClientQuestion } from '../engine/questionGenerator.ts'
import type { ProjectRecord } from './projectRecord.ts'
import type { ProjectPatch } from './projectRepository.ts'
import {
  addUserQuestion,
  changeWorkspaceQuestionPriority,
  createQuestionWorkspace,
  editWorkspaceQuestion,
  removeUserQuestion,
  resetGeneratedQuestionWording,
  toggleWorkspaceQuestionResolved,
  type QuestionWorkspace,
} from './questionWorkspace.ts'

export interface WorkspaceState {
  page: WorkspacePage
  request: string
  context: AnalysisContext
  clarifications: ClientClarification[]
  analysisStale: boolean
  result: AnalysisResult | null
  generatedBrief: GeneratedBriefDocument | null
  editableBrief: EditableBriefDocument | null
  checklist: DeliverablesChecklist | null
  generatedQuestions: GeneratedClientQuestion[] | null
  questionWorkspace: QuestionWorkspace | null
  isAnalyzing: boolean
  error: string | null
}

export type WorkspaceAction =
  | { type: 'navigate'; page: WorkspacePage }
  | { type: 'project-loaded'; record: ProjectRecord; page?: WorkspacePage }
  | { type: 'request-changed'; request: string }
  | { type: 'context-changed'; context: AnalysisContext }
  | { type: 'sample-selected'; request: string }
  | { type: 'cleared' }
  | { type: 'analysis-started' }
  | { type: 'analysis-invalid'; message: string }
  | { type: 'analysis-failed'; message: string }
  | { type: 'analysis-succeeded'; result: AnalysisResult }
  | { type: 'clarification-recorded'; clarification: ClientClarification }
  | { type: 'clarification-removed'; questionId: string }
  | { type: 'brief-section-edited'; sectionId: string; changes: { heading?: string; content?: string } }
  | { type: 'brief-title-edited'; title: string }
  | { type: 'brief-note-added'; text: string }
  | { type: 'brief-note-edited'; noteId: string; text: string }
  | { type: 'brief-note-removed'; noteId: string }
  | { type: 'brief-reset' }
  | { type: 'checklist-item-toggled'; itemId: string }
  | { type: 'checklist-item-added'; description: string; status: Classification }
  | { type: 'checklist-item-edited'; itemId: string; description: string }
  | { type: 'checklist-item-removed'; itemId: string }
  | { type: 'checklist-item-note-edited'; itemId: string; note: string }
  | { type: 'question-wording-edited'; questionId: string; wording: string }
  | { type: 'question-priority-changed'; questionId: string; priority: QuestionPriority }
  | { type: 'question-resolution-toggled'; questionId: string }
  | { type: 'user-question-added'; wording: string; priority: QuestionPriority }
  | { type: 'user-question-removed'; questionId: string }
  | { type: 'question-wording-reset'; questionId: string }

export const initialWorkspaceState: WorkspaceState = {
  page: 'new-analysis',
  request: '',
  context: {},
  clarifications: [],
  analysisStale: false,
  result: null,
  generatedBrief: null,
  editableBrief: null,
  checklist: null,
  generatedQuestions: null,
  questionWorkspace: null,
  isAnalyzing: false,
  error: null,
}

export function contextsMatch(left: AnalysisContext, right: AnalysisContext): boolean {
  return (
    left.projectTypeOverride === right.projectTypeOverride &&
    (left.domainProfile ?? 'general') === (right.domainProfile ?? 'general') &&
    left.currencyHint === right.currencyHint
  )
}

export function isAnalysisStale(
  request: string,
  context: AnalysisContext,
  result: AnalysisResult | null,
): boolean {
  if (!result) return false
  return request !== result.originalRequest || !contextsMatch(context, result.analysisContext)
}

function applyClarificationsToResult(
  result: AnalysisResult,
  rawClarifications: readonly ClientClarification[],
): { result: AnalysisResult; clarifications: ClientClarification[] } {
  const clarifications = normalizeClarifications(rawClarifications, result.questions)
  return {
    clarifications,
    result: {
      ...result,
      clarifications,
      clarificationReadiness: computeClarificationReadiness(result.checklistDecisions, clarifications),
    },
  }
}

export function stateToProjectPatch(state: WorkspaceState): ProjectPatch {
  return {
    draftRequest: state.request,
    originalRequest: state.result?.originalRequest ?? '',
    analysisContext: state.context,
    analysisResult: state.result,
    generatedBrief: state.generatedBrief,
    editableBrief: state.editableBrief,
    checklist: state.checklist,
    questionWorkspace: state.questionWorkspace,
    clarifications: state.clarifications,
  }
}

export function workspaceReducer(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
  switch (action.type) {
    case 'navigate':
      return { ...state, page: action.page }
    case 'project-loaded': {
      const { record } = action
      const result = record.analysisResult
      const generatedBrief = record.generatedBrief ?? (result ? createGeneratedBrief(result) : null)
      const editableBrief = record.editableBrief ?? (generatedBrief ? createEditableBrief(generatedBrief) : null)
      const checklist = record.checklist ?? (result ? createDeliverablesChecklist(result) : null)
      const questionWorkspace = record.questionWorkspace ?? (result ? createQuestionWorkspace(result.questions) : null)
      const request = record.draftRequest || record.originalRequest
      return {
        page: action.page ?? (result ? 'review' : 'new-analysis'),
        request,
        context: record.analysisContext,
        clarifications: [...record.clarifications],
        analysisStale: isAnalysisStale(request, record.analysisContext, result),
        result,
        generatedBrief,
        editableBrief,
        checklist,
        generatedQuestions: result ? [...result.questions] : null,
        questionWorkspace,
        isAnalyzing: false,
        error: null,
      }
    }
    case 'request-changed':
      return {
        ...state,
        request: action.request,
        analysisStale: isAnalysisStale(action.request, state.context, state.result),
        error: null,
      }
    case 'context-changed':
      return {
        ...state,
        context: action.context,
        analysisStale: isAnalysisStale(state.request, action.context, state.result),
        error: null,
      }
    case 'sample-selected':
      return {
        ...state,
        request: action.request,
        context: {},
        clarifications: [],
        analysisStale: false,
        result: null,
        generatedBrief: null,
        editableBrief: null,
        checklist: null,
        generatedQuestions: null,
        questionWorkspace: null,
        error: null,
      }
    case 'cleared':
      return { ...initialWorkspaceState, page: state.page }
    case 'analysis-started':
      return { ...state, isAnalyzing: true, error: null }
    case 'analysis-invalid':
    case 'analysis-failed':
      return { ...state, isAnalyzing: false, error: action.message }
    case 'analysis-succeeded': {
      const generatedBrief = createGeneratedBrief(action.result)
      return {
        ...state,
        page: 'review',
        request: action.result.originalRequest,
        context: {
          ...(action.result.analysisContext.projectTypeOverride
            ? { projectTypeOverride: action.result.analysisContext.projectTypeOverride }
            : {}),
          ...(action.result.analysisContext.domainProfile
            ? { domainProfile: action.result.analysisContext.domainProfile }
            : {}),
          ...(action.result.analysisContext.currencyHint
            ? { currencyHint: action.result.analysisContext.currencyHint }
            : {}),
        },
        clarifications: [...action.result.clarifications],
        analysisStale: false,
        result: action.result,
        generatedBrief,
        editableBrief: createEditableBrief(generatedBrief),
        checklist: createDeliverablesChecklist(action.result),
        generatedQuestions: [...action.result.questions],
        questionWorkspace: createQuestionWorkspace(action.result.questions),
        isAnalyzing: false,
        error: null,
      }
    }
    case 'clarification-recorded': {
      // Never attach clarifications to a stale analysis result.
      if (state.analysisStale) return state
      const answer = action.clarification.answer.trim().slice(0, MAX_CLARIFICATION_ANSWER_LENGTH)
      const questionId = action.clarification.questionId.trim()
      if (!answer || !questionId || !isValidClarificationTimestamp(action.clarification.timestamp)) return state
      const author = (action.clarification.author.trim() || 'Client').slice(0, MAX_CLARIFICATION_AUTHOR_LENGTH)
      const filtered = state.clarifications.filter((item) => item.questionId !== questionId)
      const nextList = [...filtered, { ...action.clarification, questionId, answer, author }]
      if (!state.result) return { ...state, clarifications: nextList }
      const updated = applyClarificationsToResult(state.result, nextList)
      return { ...state, result: updated.result, clarifications: updated.clarifications }
    }
    case 'clarification-removed': {
      const nextList = state.clarifications.filter((item) => item.questionId !== action.questionId)
      if (!state.result) return { ...state, clarifications: nextList }
      const updated = applyClarificationsToResult(state.result, nextList)
      return { ...state, result: updated.result, clarifications: updated.clarifications }
    }
    case 'brief-section-edited':
      return state.editableBrief
        ? { ...state, editableBrief: editBriefSection(state.editableBrief, action.sectionId, action.changes) }
        : state
    case 'brief-title-edited':
      return state.editableBrief
        ? { ...state, editableBrief: editBriefTitle(state.editableBrief, action.title) }
        : state
    case 'brief-note-added':
      return state.editableBrief
        ? { ...state, editableBrief: addUserBriefNote(state.editableBrief, action.text) }
        : state
    case 'brief-note-edited':
      return state.editableBrief
        ? { ...state, editableBrief: editUserBriefNote(state.editableBrief, action.noteId, action.text) }
        : state
    case 'brief-note-removed':
      return state.editableBrief
        ? { ...state, editableBrief: removeUserBriefNote(state.editableBrief, action.noteId) }
        : state
    case 'brief-reset':
      return state.generatedBrief
        ? { ...state, editableBrief: resetEditableBrief(state.generatedBrief) }
        : state
    case 'checklist-item-toggled':
      return state.checklist
        ? { ...state, checklist: toggleChecklistItem(state.checklist, action.itemId) }
        : state
    case 'checklist-item-added':
      return state.checklist
        ? { ...state, checklist: addUserChecklistItem(state.checklist, action.description, action.status) }
        : state
    case 'checklist-item-edited':
      return state.checklist
        ? { ...state, checklist: editUserChecklistItem(state.checklist, action.itemId, action.description) }
        : state
    case 'checklist-item-removed':
      return state.checklist
        ? { ...state, checklist: removeUserChecklistItem(state.checklist, action.itemId) }
        : state
    case 'checklist-item-note-edited':
      return state.checklist
        ? { ...state, checklist: setChecklistItemNote(state.checklist, action.itemId, action.note) }
        : state
    case 'question-wording-edited':
      return state.questionWorkspace
        ? { ...state, questionWorkspace: editWorkspaceQuestion(state.questionWorkspace, action.questionId, action.wording) }
        : state
    case 'question-priority-changed':
      return state.questionWorkspace
        ? { ...state, questionWorkspace: changeWorkspaceQuestionPriority(state.questionWorkspace, action.questionId, action.priority) }
        : state
    case 'question-resolution-toggled':
      return state.questionWorkspace
        ? { ...state, questionWorkspace: toggleWorkspaceQuestionResolved(state.questionWorkspace, action.questionId) }
        : state
    case 'user-question-added':
      return state.questionWorkspace
        ? { ...state, questionWorkspace: addUserQuestion(state.questionWorkspace, action.wording, action.priority) }
        : state
    case 'user-question-removed': {
      if (!state.questionWorkspace) return state
      const nextQuestionWorkspace = removeUserQuestion(state.questionWorkspace, action.questionId)
      const removed = nextQuestionWorkspace.items.length !== state.questionWorkspace.items.length
      if (!removed) return state
      const nextClarifications = state.clarifications.filter((item) => item.questionId !== action.questionId)
      if (!state.result) {
        return { ...state, questionWorkspace: nextQuestionWorkspace, clarifications: nextClarifications }
      }
      const updated = applyClarificationsToResult(state.result, nextClarifications)
      return {
        ...state,
        questionWorkspace: nextQuestionWorkspace,
        result: updated.result,
        clarifications: updated.clarifications,
      }
    }
    case 'question-wording-reset':
      return state.questionWorkspace
        ? { ...state, questionWorkspace: resetGeneratedQuestionWording(state.questionWorkspace, action.questionId) }
        : state
  }
}
