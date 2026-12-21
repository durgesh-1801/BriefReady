import type { AnalysisResult } from '../engine/types.ts'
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
import type { Classification } from '../engine/types.ts'
import type { QuestionPriority, GeneratedClientQuestion } from '../engine/questionGenerator.ts'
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
  | { type: 'request-changed'; request: string }
  | { type: 'sample-selected'; request: string }
  | { type: 'cleared' }
  | { type: 'analysis-started' }
  | { type: 'analysis-invalid'; message: string }
  | { type: 'analysis-failed'; message: string }
  | { type: 'analysis-succeeded'; result: AnalysisResult }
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
  result: null,
  generatedBrief: null,
  editableBrief: null,
  checklist: null,
  generatedQuestions: null,
  questionWorkspace: null,
  isAnalyzing: false,
  error: null,
}

export function workspaceReducer(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
  switch (action.type) {
    case 'navigate':
      return { ...state, page: action.page }
    case 'request-changed':
      return { ...state, request: action.request, error: null }
    case 'sample-selected':
      return {
        ...state,
        request: action.request,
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
    case 'user-question-removed':
      return state.questionWorkspace
        ? { ...state, questionWorkspace: removeUserQuestion(state.questionWorkspace, action.questionId) }
        : state
    case 'question-wording-reset':
      return state.questionWorkspace
        ? { ...state, questionWorkspace: resetGeneratedQuestionWording(state.questionWorkspace, action.questionId) }
        : state
  }
}
