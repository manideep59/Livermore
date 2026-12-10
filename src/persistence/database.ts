/**
 * IndexedDB database for Livermore local save slots.
 *
 * This module is intentionally outside the pure simulation engine.
 */
import Dexie, { type Table } from 'dexie'

export interface SaveSlotRecord {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  lastPlayedAt: number
  snapshotVersion: number
  tick: number
  seed: string | number
  investorLevel: string
  serializedState: string
}

export interface SaveSlotMetadata {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  lastPlayedAt: number
  snapshotVersion: number
  tick: number
  seed: string | number
  investorLevel: string
}

export class LivermoreDatabase extends Dexie {
  saves!: Table<SaveSlotRecord, string>

  constructor(databaseName = 'livermore-local') {
    super(databaseName)
    this.version(1).stores({
      saves: '&id, updatedAt, lastPlayedAt, investorLevel, tick',
    })
  }
}

export const livermoreDatabase = new LivermoreDatabase()

export function toSaveSlotMetadata(record: SaveSlotRecord): SaveSlotMetadata {
  const { serializedState: _serializedState, ...metadata } = record
  return metadata
}
