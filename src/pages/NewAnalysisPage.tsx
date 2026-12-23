import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { SAMPLE_REQUESTS } from '../data/sampleRequests.ts'
import { Button } from '../components/Button.tsx'
import { StatusLegend } from '../components/StatusLegend.tsx'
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
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const requestHasValidationError = Boolean(error) && !validateClientRequest(request).valid
  const activeError = error ?? fileError
  useEffect(() => {
    focusRequestError(activeError, errorMessageRef.current)
  }, [activeError])

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFileError(null)
    if (!isAnalyzing) onAnalyze()
  }

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    if (!file) return
    setFileError(null)
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onRequestChange(reader.result.slice(0, MAX_REQUEST_LENGTH))
      } else {
        setFileError('The selected file could not be read as text. Try a plain-text file.')
      }
    }
    reader.onerror = () => {
      setFileError('The selected file could not be read. Check the file permissions and try again.')
    }
    reader.readAsText(file)
    event.currentTarget.value = ''
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-[#ECECEF]">New analysis</h1>
        <p className="mt-1 text-[13px] leading-5 text-[#8A8A91]">
          Paste the client message verbatim to extract source-linked requirements.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        aria-busy={isAnalyzing}
        className="rounded-[6px] border border-[#222225] bg-[#141417]"
      >
        <div className="flex items-center justify-between gap-4 border-b border-[#222225] px-5 py-3.5">
          <div>
            <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[#8A8A91]">
              Source material
            </p>
            <h2 id="request-intake-heading" className="mt-1 text-[14px] font-semibold tracking-[-0.015em] text-[#ECECEF]">
              Client request
            </h2>
          </div>
          <span className="hidden font-mono text-[11px] text-[#8A8A91] sm:block">Verbatim intake</span>
        </div>

        <div className="space-y-5 p-5">
          <div className="max-w-md space-y-1.5">
            <label htmlFor="sample-request" className="block text-[13px] font-medium text-[#ECECEF]">
              Sample request
            </label>
            <select
              id="sample-request"
              value=""
              disabled={isAnalyzing}
              onChange={(event) => {
                const sample = SAMPLE_REQUESTS.find((item) => item.id === event.currentTarget.value)
                if (sample) {
                  setFileError(null)
                  onSelectSample(sample.request)
                }
              }}
              className="block min-h-9 w-full rounded-[6px] border border-[#222225] bg-[#0E0E10] px-3 text-[13px] text-[#ECECEF] transition-[border-color] duration-150 hover:border-[#323236] focus:border-[#ECECEF] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
            >
              <option value="">Choose a sample request...</option>
              {SAMPLE_REQUESTS.map((sample) => (
                <option key={sample.id} value={sample.id}>{sample.label}</option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-4">
              <label htmlFor="client-request" className="text-[13px] font-medium text-[#ECECEF]">
                Client message
              </label>
              <span id="request-count" className="font-mono text-[11px] tabular-nums text-[#8A8A91]" aria-live="polite">
                {request.length.toLocaleString('en-US')} / {MAX_REQUEST_LENGTH.toLocaleString('en-US')}
              </span>
            </div>
            <textarea
              id="client-request"
              value={request}
              maxLength={MAX_REQUEST_LENGTH}
              disabled={isAnalyzing}
              aria-describedby="request-count request-error"
              aria-invalid={requestHasValidationError}
              onChange={(event) => {
                setFileError(null)
                onRequestChange(event.currentTarget.value)
              }}
              placeholder={'From: Rohan Mehta <rohan@jaipurcraft.in>\nSubject: Website Redesign / Artisan E-commerce\n\nHi team, Rohan here from Jaipur Craft Co. We need a fast mobile-first checkout with UPI and Razorpay. Budget is ₹15-20L, timeline 12 weeks.'}
              rows={10}
              className="block min-h-60 w-full resize-y rounded-[6px] border border-[#222225] bg-[#0E0E10] px-4 py-3 font-mono text-[13px] leading-6 text-[#ECECEF] placeholder:text-[#8A8A91]/60 transition-[border-color] duration-150 hover:border-[#323236] focus:border-[#ECECEF] focus:outline-none"
            />
          </div>

          <div className="flex flex-col gap-3 border-t border-[#222225] pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" disabled={isAnalyzing}>
                {isAnalyzing ? 'Analyzing...' : 'Run analysis'}
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.md,.eml,.csv,text/plain"
                onChange={handleFileChange}
                className="hidden"
                aria-label="Attach client request file"
              />
              <Button
                type="button"
                variant="secondary"
                disabled={isAnalyzing}
                onClick={() => fileInputRef.current?.click()}
              >
                <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="size-3.5 text-[#8A8A91]">
                  <path d="M13.5 7.5 7.8 13.2a3.2 3.2 0 0 1-4.5-4.5l6-6a2.1 2.1 0 0 1 3 3l-6 6a1 1 0 0 1-1.4-1.4l5.3-5.3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Attach file
              </Button>
              {(request || hasResult) && (
                <Button
                  type="button"
                  variant="quiet"
                  disabled={isAnalyzing}
                  onClick={() => {
                    setFileError(null)
                    onClear()
                  }}
                >
                  Clear
                </Button>
              )}
            </div>

            <div className="min-h-5 text-[12px] leading-5 text-[#8A8A91]">
              {activeError ? (
                <p ref={errorMessageRef} id="request-error" role="alert" tabIndex={-1} className="rounded-[6px] border border-[#C26458]/45 bg-[#141417] px-2.5 py-1 font-medium text-[#D48379] focus:outline-2 focus:outline-offset-2 focus:outline-[#C26458]">
                  {fileError && !error
                    ? fileError
                    : `${activeError} ${requestHasValidationError
                      ? 'Correct the request above and submit it again.'
                      : 'Your original request is preserved above. Review it and try again.'}`}
                </p>
              ) : isAnalyzing ? (
                <p id="request-error" role="status" aria-live="polite">Analyzing the request...</p>
              ) : (
                <p id="request-error">The request is passed to analysis exactly as entered.</p>
              )}
            </div>
          </div>
        </div>
      </form>

      <section className="flex flex-wrap items-center justify-between gap-3 pt-1" aria-labelledby="status-heading">
        <div className="flex flex-wrap items-center gap-3">
          <h2 id="status-heading" className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#8A8A91]">
            Status key
          </h2>
          <StatusLegend />
        </div>
        <p className="text-[12px] text-[#8A8A91]">Each status is shown with a text label as well as a restrained colour.</p>
      </section>
    </div>
  )
}
