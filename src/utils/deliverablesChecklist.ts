import type { AnalysisResult, Classification, Evidence } from '../engine/types.ts'

export type ChecklistStatusFilter = 'all' | Classification

interface ChecklistItemBase {
  id: string
  description: string
  status: Classification
  completed: boolean
  note: string
  evidence: Evidence[]
}

export interface AnalysisChecklistItem extends ChecklistItemBase {
  origin: 'analysis'
  statusSource: 'engine'
  sourceRequirementId: string
}

export interface UserChecklistItem extends ChecklistItemBase {
  origin: 'user'
  statusSource: 'user'
}

export type DeliverablesChecklistItem = AnalysisChecklistItem | UserChecklistItem

export interface DeliverablesChecklist {
  items: DeliverablesChecklistItem[]
  nextUserItemId: number
}

/** Converts final analysis requirements into checklist rows without changing their classifications. */
export function createDeliverablesChecklist(result: AnalysisResult): DeliverablesChecklist {
  return {
    nextUserItemId: 1,
    items: result.requirements.map((requirement) => ({
      id: `analysis-${requirement.id}`,
      description: requirement.description,
      status: requirement.classification,
      completed: false,
      note: '',
      evidence: [...requirement.evidence],
      origin: 'analysis' as const,
      statusSource: 'engine' as const,
      sourceRequirementId: requirement.id,
    })),
  }
}

export function toggleChecklistItem(checklist: DeliverablesChecklist, itemId: string): DeliverablesChecklist {
  return {
    ...checklist,
    items: checklist.items.map((item) => item.id === itemId ? { ...item, completed: !item.completed } : item),
  }
}

export function addUserChecklistItem(
  checklist: DeliverablesChecklist,
  description: string,
  status: Classification,
): DeliverablesChecklist {
  const nextId = checklist.nextUserItemId
  return {
    nextUserItemId: nextId + 1,
    items: [...checklist.items, {
      id: `user-checklist-${nextId}`,
      description,
      status,
      completed: false,
      note: '',
      evidence: [],
      origin: 'user',
      statusSource: 'user',
    }],
  }
}

export function editUserChecklistItem(
  checklist: DeliverablesChecklist,
  itemId: string,
  description: string,
): DeliverablesChecklist {
  return {
    ...checklist,
    items: checklist.items.map((item) => item.id === itemId && item.origin === 'user'
      ? { ...item, description }
      : item),
  }
}

export function removeUserChecklistItem(checklist: DeliverablesChecklist, itemId: string): DeliverablesChecklist {
  return {
    ...checklist,
    items: checklist.items.filter((item) => item.id !== itemId || item.origin !== 'user'),
  }
}

export function setChecklistItemNote(
  checklist: DeliverablesChecklist,
  itemId: string,
  note: string,
): DeliverablesChecklist {
  return {
    ...checklist,
    items: checklist.items.map((item) => item.id === itemId ? { ...item, note } : item),
  }
}

export function filterChecklistItems(
  checklist: DeliverablesChecklist,
  filter: ChecklistStatusFilter,
): DeliverablesChecklistItem[] {
  return filter === 'all' ? [...checklist.items] : checklist.items.filter((item) => item.status === filter)
}

export function checklistCompletionCounts(checklist: DeliverablesChecklist): { completed: number; outstanding: number } {
  const completed = checklist.items.filter((item) => item.completed).length
  return { completed, outstanding: checklist.items.length - completed }
}
