export type SaveExecutor<TPatch> = (patch: TPatch) => Promise<boolean>

export interface AutosaveQueueOptions<TPatch> {
  debounceMs?: number
  execute: SaveExecutor<TPatch>
}

/**
 * Serialized, debounced autosave queue that:
 * - Never overlaps two concurrent writes.
 * - Never drops a patch queued while an earlier write is in flight.
 * - Retains the last failed patch so callers can explicitly retry without data loss.
 * - Supports explicit flush() before project switches/creation/sign-out.
 * - Works identically for fast localStorage writes and async Supabase writes.
 */
export class AutosaveQueue<TPatch> {
  private readonly debounceMs: number
  private readonly execute: SaveExecutor<TPatch>
  private timer: ReturnType<typeof setTimeout> | null = null
  private pending: TPatch | null = null
  private hasPending = false
  private failedPatch: TPatch | null = null
  private hasFailed = false
  private inFlight: Promise<boolean> | null = null
  private disposed = false

  constructor(options: AutosaveQueueOptions<TPatch>) {
    this.debounceMs = options.debounceMs ?? 700
    this.execute = options.execute
  }

  get isDirty(): boolean {
    return this.hasPending || this.hasFailed || this.inFlight !== null
  }

  get hasPendingPatch(): boolean {
    return this.hasPending
  }

  get hasFailedPatch(): boolean {
    return this.hasFailed
  }

  get isWriting(): boolean {
    return this.inFlight !== null
  }

  schedule(patch: TPatch): void {
    if (this.disposed) return
    this.pending = patch
    this.hasPending = true
    this.failedPatch = null
    this.hasFailed = false
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.drain()
    }, this.debounceMs)
  }

  /** Immediately drains any pending and in-flight writes sequentially. */
  async flush(): Promise<boolean> {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
    return this.drain()
  }

  /** Retries the last failed patch (or any newer pending patch that arrived after failure). */
  async retry(): Promise<boolean> {
    if (this.disposed) return false
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (!this.hasPending && this.hasFailed) {
      this.pending = this.failedPatch
      this.hasPending = true
      this.failedPatch = null
      this.hasFailed = false
    }
    return this.drain()
  }

  cancel(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.pending = null
    this.hasPending = false
    this.failedPatch = null
    this.hasFailed = false
  }

  /** Rewrites any queued pending or failed patch in place (e.g., isolating draftRequest before switching projects). */
  transformPending(transform: (patch: TPatch) => TPatch): void {
    if (this.hasPending && this.pending !== null) {
      this.pending = transform(this.pending)
    }
    if (this.hasFailed && this.failedPatch !== null) {
      this.failedPatch = transform(this.failedPatch)
    }
  }

  dispose(): void {
    this.disposed = true
    this.cancel()
  }

  private async drain(): Promise<boolean> {
    if (this.inFlight) {
      const inFlightOk = await this.inFlight
      if (this.hasPending && !this.disposed) {
        return inFlightOk ? this.drain() : false
      }
      return inFlightOk && !this.hasFailed
    }
    if (!this.hasPending) {
      return !this.hasFailed
    }

    const patchToSave = this.pending as TPatch
    this.pending = null
    this.hasPending = false

    const run = this.execute(patchToSave)
    this.inFlight = run
    let ok = false
    try {
      ok = await run
    } finally {
      this.inFlight = null
    }

    if (ok) {
      this.failedPatch = null
      this.hasFailed = false
      // Re-queue if more changes arrived while the write was in flight.
      if (this.hasPending && !this.disposed) {
        return this.drain()
      }
      return true
    }

    // Preserve the failed patch only if no newer patch replaced it while in flight.
    if (!this.hasPending) {
      this.failedPatch = patchToSave
      this.hasFailed = true
    }
    return false
  }
}

/** Deterministic string signature for comparing project patches before persisting. */
export function computePatchSignature(patch: unknown): string {
  return JSON.stringify(patch)
}
