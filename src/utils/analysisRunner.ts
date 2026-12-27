import { analyzeRequest } from '../engine/analyzeRequest.ts'
import type { AnalysisContext, AnalysisResult } from '../engine/types.ts'

export const MAX_REQUEST_LENGTH = 20_000

export type RequestValidation =
  | { valid: true }
  | { valid: false; message: string }

export function validateClientRequest(request: string): RequestValidation {
  if (request.length === 0) {
    return { valid: false, message: 'Enter the client request before starting an analysis.' }
  }
  if (request.trim().length === 0) {
    return { valid: false, message: "The request contains only whitespace. Add the client's request text to continue." }
  }
  if (request.length > MAX_REQUEST_LENGTH) {
    return { valid: false, message: `The request is over the ${MAX_REQUEST_LENGTH.toLocaleString('en-US')} character limit. Shorten it and try again.` }
  }
  return { valid: true }
}

export type AnalysisExecutionResult =
  | { status: 'success'; result: AnalysisResult }
  | { status: 'invalid'; message: string }
  | { status: 'busy' }
  | { status: 'error'; message: string }

export type AnalysisFunction = (originalRequest: string, context?: AnalysisContext) => AnalysisResult

/** UI workflow adapter. It passes the original string through to the pure engine unchanged. */
export class AnalysisRunner {
  private running = false
  private readonly analyzer: AnalysisFunction

  constructor(analyzer: AnalysisFunction = analyzeRequest) {
    this.analyzer = analyzer
  }

  get isRunning(): boolean {
    return this.running
  }

  async run(originalRequest: string, context?: AnalysisContext): Promise<AnalysisExecutionResult> {
    if (this.running) return { status: 'busy' }

    const validation = validateClientRequest(originalRequest)
    if (!validation.valid) return { status: 'invalid', message: validation.message }

    this.running = true
    try {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      return { status: 'success', result: this.analyzer(originalRequest, context) }
    } catch {
      return {
        status: 'error',
        message: 'The request could not be analyzed. Please try again.',
      }
    } finally {
      this.running = false
    }
  }
}
