import { useEffect, useRef, type FormEvent } from 'react'
import { SAMPLE_REQUESTS } from '../data/sampleRequests.ts'
import { Button } from '../components/Button.tsx'
import { SectionHeader } from '../components/SectionHeader.tsx'
import { StatusLegend } from '../components/StatusLegend.tsx'
import { TextAreaField } from '../components/TextAreaField.tsx'
import { MAX_REQUEST_LENGTH, validateClientRequest } from '../utils/analysisRunner.ts'
import { focusRequestError } from '../utils/focusRequestError.ts'

interface NewAnalysisPageProps {
  request: string
  error: string | null
  isAnalyzing: boolean
  hasResult: boolean
  onRequestChange: (request: string) => void
  onSelectSample: (request: string) => void
  onClear: () => void
  onAnalyze: () => void
}

export function NewAnalysisPage({
  request,
  error,
  isAnalyzing,
  hasResult,
  onRequestChange,
  onSelectSample,
  onClear,
  onAnalyze,
}: NewAnalysisPageProps) {
  const errorMessageRef = useRef<HTMLParagraphElement>(null)
  const requestHasValidationError = Boolean(error) && !validateClientRequest(request).valid
  useEffect(() => {
    focusRequestError(error, errorMessageRef.current)
  }, [error])

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!isAnalyzing) onAnalyze()
  }

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Request intake"
        title="New analysis"
        description="Start with the client's original words. BriefReady will keep every finding tied to its source evidence."
      />

      <form
        onSubmit={handleSubmit}
        aria-busy={isAnalyzing}
        className="rounded-md border border-line bg-paper p-4 sm:p-6 lg:p-7"
      >
        <div className="mb-5 flex items-start justify-between gap-4 border-b border-line pb-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-muted">01 / Source material</p>
            <h2 id="request-intake-heading" className="mt-2 text-lg font-semibold tracking-[-0.02em] text-ink">Client request</h2>
          </div>
          <span className="mt-1 hidden text-xs text-ink-muted sm:block">Original wording</span>
        </div>

        <div className="mb-5 max-w-sm space-y-2">
          <label htmlFor="sample-request" className="text-sm font-medium text-ink">Use a sample request</label>
          <select
            id="sample-request"
            value=""
            disabled={isAnalyzing}
            onChange={(event) => {
              const sample = SAMPLE_REQUESTS.find((item) => item.id === event.currentTarget.value)
              if (sample) onSelectSample(sample.request)
            }}
            className="block min-h-10 w-full rounded-md border border-line-strong bg-paper px-3 text-sm text-ink transition-colors hover:border-ink-muted focus:border-navy focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
          >
          <option value="">Choose a Round 1 request...</option>
            {SAMPLE_REQUESTS.map((sample) => (
              <option key={sample.id} value={sample.id}>{sample.label}</option>
            ))}
          </select>
        </div>

        <TextAreaField
          id="client-request"
          label="Paste the request as received"
          hint={`${MAX_REQUEST_LENGTH.toLocaleString('en-US')} character limit`}
          value={request}
          maxLength={MAX_REQUEST_LENGTH}
          disabled={isAnalyzing}
          aria-describedby="request-count request-error"
          aria-invalid={requestHasValidationError}
          onChange={(event) => onRequestChange(event.currentTarget.value)}
          placeholder="Paste the client's request here..."
          rows={9}
        />

        <div className="mt-2 flex justify-end">
          <span id="request-count" className="text-xs tabular-nums text-ink-muted" aria-live="polite">
            {request.length.toLocaleString('en-US')} / {MAX_REQUEST_LENGTH.toLocaleString('en-US')} characters
          </span>
        </div>

        <div className="mt-5 flex flex-col gap-3 border-t border-line pt-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-h-10 max-w-lg text-xs leading-5 text-ink-muted">
            {error ? (
              <p ref={errorMessageRef} id="request-error" role="alert" tabIndex={-1} className="rounded-sm font-medium text-missing focus:outline-2 focus:outline-offset-2 focus:outline-navy">
                {error} {requestHasValidationError
                  ? 'Correct the request above and submit it again.'
                  : 'Your original request is preserved above. Review it and try again.'}
              </p>
            ) : isAnalyzing ? (
              <p id="request-error" role="status" aria-live="polite">Analyzing the request...</p>
            ) : (
              <p id="request-error">The request is passed to analysis exactly as entered.</p>
            )}
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <Button type="button" variant="secondary" disabled={isAnalyzing || (!request && !hasResult)} onClick={onClear}>
              Clear
            </Button>
            <Button type="submit" disabled={isAnalyzing}>
              {isAnalyzing ? 'Analyzing...' : 'Analyze request'}
            </Button>
          </div>
        </div>
      </form>

      <section className="space-y-3" aria-labelledby="status-heading">
        <h2 id="status-heading" className="text-sm font-medium text-ink">Requirement labels</h2>
        <StatusLegend />
        <p className="text-xs leading-5 text-ink-muted">Each status is shown with a text label as well as a restrained colour.</p>
      </section>
    </div>
  )
}
