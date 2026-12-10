/**
 * Debounced autosave scheduler.
 *
 * The scheduler is UI-framework agnostic. Subscribe it to controller updates
 * from a future Zustand store; the pure simulation engine never imports it.
 */
import { serializeSimulationControllerState } from '../engine/persistence'
import type { SimulationControllerState } from '../engine/controller'

export interface AutoSaveOptions {
  delayMs?: number
  save: (slotId: string, slotName: string, serializedState: string) => Promise<unknown>
  onError?: (error: unknown) => void
}

export interface AutoSaveScheduler {
  schedule(slotId: string, slotName: string, state: SimulationControllerState): void
  flush(): Promise<void>
  cancel(): void
  dispose(): void
}

export function createAutoSaveScheduler(options: AutoSaveOptions): AutoSaveScheduler {
  const delayMs = options.delayMs ?? 1500
  if (!Number.isSafeInteger(delayMs) || delayMs < 0) {
    throw new RangeError('Autosave delay must be a non-negative safe integer')
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: { slotId: string; slotName: string; serializedState: string } | undefined
  let inFlight: Promise<void> = Promise.resolve()
  let disposed = false

  const reportError = (error: unknown) => {
    options.onError?.(error)
  }

  const flush = async () => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    if (!pending) {
      await inFlight
      return
    }

    const next = pending
    pending = undefined
    inFlight = inFlight.catch(() => undefined).then(async () => {
      await options.save(next.slotId, next.slotName, next.serializedState)
    })
    try {
      await inFlight
    } catch (error) {
      if (!pending) pending = next
      reportError(error)
      throw error
    }
  }

  const schedule = (slotId: string, slotName: string, state: SimulationControllerState) => {
    if (disposed) throw new Error('Autosave scheduler has been disposed')
    if (!slotId.trim() || !slotName.trim()) {
      throw new TypeError('Autosave requires a slot ID and name')
    }
    pending = {
      slotId,
      slotName,
      serializedState: serializeSimulationControllerState(state),
    }
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      void flush().catch(() => undefined)
    }, delayMs)
  }

  const cancel = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    pending = undefined
  }

  return {
    schedule,
    flush,
    cancel,
    dispose: () => {
      cancel()
      disposed = true
    },
  }
}
