import { useReducer, useRef } from 'react'
import { AppShell } from './components/AppShell.tsx'
import { AnalysisReviewPage } from './pages/AnalysisReviewPage.tsx'
import { GeneratedBriefPage } from './pages/GeneratedBriefPage.tsx'
import { NewAnalysisPage } from './pages/NewAnalysisPage.tsx'
import { AnalysisRunner, validateClientRequest } from './utils/analysisRunner.ts'
import { initialWorkspaceState, workspaceReducer } from './utils/workspaceState.ts'

function App() {
  const [state, dispatch] = useReducer(workspaceReducer, initialWorkspaceState)
  const runnerRef = useRef<AnalysisRunner | null>(null)
  if (runnerRef.current === null) runnerRef.current = new AnalysisRunner()
  const runner = runnerRef.current

  const analyze = () => {
    if (runner.isRunning) return

    const validation = validateClientRequest(state.request)
    if (!validation.valid) {
      dispatch({ type: 'analysis-invalid', message: validation.message })
      return
    }

    dispatch({ type: 'analysis-started' })
    void runner.run(state.request).then((outcome) => {
      if (outcome.status === 'success') {
        dispatch({ type: 'analysis-succeeded', result: outcome.result })
      } else if (outcome.status === 'invalid' || outcome.status === 'error') {
        dispatch({ type: outcome.status === 'invalid' ? 'analysis-invalid' : 'analysis-failed', message: outcome.message })
      }
    })
  }

  return (
    <AppShell activePage={state.page} hasResult={state.result !== null} onNavigate={(page) => dispatch({ type: 'navigate', page })}>
      {state.page === 'new-analysis' && (
        <NewAnalysisPage
          request={state.request}
          error={state.error}
          isAnalyzing={state.isAnalyzing}
          hasResult={state.result !== null}
          onRequestChange={(request) => dispatch({ type: 'request-changed', request })}
          onSelectSample={(request) => dispatch({ type: 'sample-selected', request })}
          onClear={() => dispatch({ type: 'cleared' })}
          onAnalyze={analyze}
        />
      )}
      {state.page === 'review' && (
        <AnalysisReviewPage result={state.result} onNavigateToBrief={() => dispatch({ type: 'navigate', page: 'brief' })} />
      )}
      {state.page === 'brief' && (
        <GeneratedBriefPage
          result={state.result}
          generated={state.generatedBrief}
          editable={state.editableBrief}
          checklist={state.checklist}
          questionWorkspace={state.questionWorkspace}
          onSectionEdit={(sectionId, changes) => dispatch({ type: 'brief-section-edited', sectionId, changes })}
          onTitleEdit={(title) => dispatch({ type: 'brief-title-edited', title })}
          onAddNote={(text) => dispatch({ type: 'brief-note-added', text })}
          onEditNote={(noteId, text) => dispatch({ type: 'brief-note-edited', noteId, text })}
          onRemoveNote={(noteId) => dispatch({ type: 'brief-note-removed', noteId })}
          onReset={() => dispatch({ type: 'brief-reset' })}
          onToggleChecklistItem={(itemId) => dispatch({ type: 'checklist-item-toggled', itemId })}
          onAddChecklistItem={(description, status) => dispatch({ type: 'checklist-item-added', description, status })}
          onEditChecklistItem={(itemId, description) => dispatch({ type: 'checklist-item-edited', itemId, description })}
          onRemoveChecklistItem={(itemId) => dispatch({ type: 'checklist-item-removed', itemId })}
          onEditChecklistNote={(itemId, note) => dispatch({ type: 'checklist-item-note-edited', itemId, note })}
          onEditQuestion={(questionId, wording) => dispatch({ type: 'question-wording-edited', questionId, wording })}
          onChangeQuestionPriority={(questionId, priority) => dispatch({ type: 'question-priority-changed', questionId, priority })}
          onToggleQuestionResolved={(questionId) => dispatch({ type: 'question-resolution-toggled', questionId })}
          onAddQuestion={(wording, priority) => dispatch({ type: 'user-question-added', wording, priority })}
          onRemoveQuestion={(questionId) => dispatch({ type: 'user-question-removed', questionId })}
          onResetQuestionWording={(questionId) => dispatch({ type: 'question-wording-reset', questionId })}
        />
      )}
    </AppShell>
  )
}

export default App
