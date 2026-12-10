/**
 * Save-slot repository backed by IndexedDB through Dexie.
 */
import {
  LivermoreDatabase,
  livermoreDatabase,
  toSaveSlotMetadata,
  type SaveSlotMetadata,
  type SaveSlotRecord,
} from './database'
import {
  CONTROLLER_SNAPSHOT_VERSION,
  restoreSimulationControllerState,
  serializeSimulationControllerState,
} from '../engine/persistence'
import type { SimulationControllerState } from '../engine/controller'
import type { SnapshotMigrationRegistry } from '../engine/snapshotMigrations'

export interface SaveStoreOptions {
  database?: LivermoreDatabase
  now?: () => number
  migrations?: SnapshotMigrationRegistry
}

export type SaveSlotSummary = SaveSlotMetadata

function validateSlotId(id: string): void {
  if (typeof id !== 'string' || !id.trim()) {
    throw new TypeError('Save slot ID must be a non-empty string')
  }
}

function validateSlotName(name: string): string {
  if (typeof name !== 'string' || !name.trim()) {
    throw new TypeError('Save slot name must be a non-empty string')
  }
  const normalized = name.trim()
  if (normalized.length > 48) {
    throw new RangeError('Save slot name cannot exceed 48 characters')
  }
  return normalized
}

export class SaveStore {
  private readonly database: LivermoreDatabase
  private readonly now: () => number
  private readonly migrations: SnapshotMigrationRegistry

  constructor(options: SaveStoreOptions = {}) {
    this.database = options.database ?? livermoreDatabase
    this.now = options.now ?? Date.now
    this.migrations = options.migrations ?? {}
  }

  async listSaveSlots(): Promise<SaveSlotSummary[]> {
    const records = await this.database.saves.orderBy('updatedAt').reverse().toArray()
    records.sort((a, b) => {
      if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt
      // Stable tie-breaker: newest slot IDs sort first when timestamps match.
      return b.id.localeCompare(a.id)
    })
    return records.map(toSaveSlotMetadata)
  }

  async getSaveSlot(id: string): Promise<SaveSlotSummary | undefined> {
    validateSlotId(id)
    const record = await this.database.saves.get(id)
    return record ? toSaveSlotMetadata(record) : undefined
  }

  /** Create or overwrite a named slot without mutating the running state. */
  async save(id: string, name: string, state: SimulationControllerState): Promise<SaveSlotSummary> {
    return this.saveSerialized(id, name, serializeSimulationControllerState(state))
  }

  /** Persist an already-serialized, validated controller snapshot (used by autosave). */
  async saveSerialized(id: string, name: string, serializedState: string): Promise<SaveSlotSummary> {
    validateSlotId(id)
    const normalizedName = validateSlotName(name)
    const state = restoreSimulationControllerState(serializedState, this.migrations)
    const normalizedSerializedState = serializeSimulationControllerState(state)
    const timestamp = this.now()
    if (!Number.isSafeInteger(timestamp) || timestamp < 0) {
      throw new RangeError('Save timestamp must be a non-negative safe integer')
    }

    const existing = await this.database.saves.get(id)
    const record: SaveSlotRecord = {
      id,
      name: normalizedName,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
      lastPlayedAt: existing?.lastPlayedAt ?? timestamp,
      snapshotVersion: CONTROLLER_SNAPSHOT_VERSION,
      tick: state.game.tick,
      seed: state.game.seed,
      investorLevel: state.tradingAccount.wallet.investorLevel,
      serializedState: normalizedSerializedState,
    }
    await this.database.saves.put(record)
    return toSaveSlotMetadata(record)
  }

  /** Validate a snapshot before returning it and update its last-played time. */
  async load(id: string): Promise<SimulationControllerState> {
    validateSlotId(id)
    const record = await this.database.saves.get(id)
    if (!record) throw new Error(`Save slot not found: ${id}`)

    const state = restoreSimulationControllerState(record.serializedState, this.migrations)
    await this.database.saves.update(id, { lastPlayedAt: this.now() })
    return state
  }

  async rename(id: string, name: string): Promise<SaveSlotSummary> {
    validateSlotId(id)
    const normalizedName = validateSlotName(name)
    const record = await this.database.saves.get(id)
    if (!record) throw new Error(`Save slot not found: ${id}`)
    const updated = { ...record, name: normalizedName, updatedAt: this.now() }
    await this.database.saves.put(updated)
    return toSaveSlotMetadata(updated)
  }

  async delete(id: string): Promise<void> {
    validateSlotId(id)
    await this.database.saves.delete(id)
  }

  async close(): Promise<void> {
    this.database.close()
  }
}

export const saveStore = new SaveStore()
