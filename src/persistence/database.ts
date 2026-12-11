/**
 * IndexedDB database for Livermore local save slots and independent game profiles.
 *
 * This module stays outside the pure simulation engine.
 */
import Dexie, { type Table } from 'dexie'
import type { InvestorLevel } from '../engine/trading/wallet'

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
  /** Supabase auth user ID, or a reserved local owner for legacy saves. */
  ownerId?: string
  /** Game profile this save belongs to. */
  profileId?: string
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
  ownerId?: string
  profileId?: string
}

export interface GameProfileRecord {
  id: string
  ownerId: string
  name: string
  investorLevel: InvestorLevel
  seed: string | number
  createdAt: number
  updatedAt: number
  lastPlayedAt: number
  /** Last acknowledged cloud snapshot revision, absent until first sync. */
  cloudRevision?: number
}

export interface SyncQueueRecord {
  id: string
  ownerId: string
  profileId: string
  kind: 'profile' | 'snapshot' | 'delete'
  createdAt: number
  attempts: number
  lastError?: string
  expectedRevision?: number
}

export const LEGACY_LOCAL_OWNER_ID = 'local:legacy'

export class LivermoreDatabase extends Dexie {
  saves!: Table<SaveSlotRecord, string>
  gameProfiles!: Table<GameProfileRecord, string>
  syncQueue!: Table<SyncQueueRecord, string>

  constructor(databaseName = 'livermore-local') {
    super(databaseName)
    this.version(1).stores({
      saves: '&id, updatedAt, lastPlayedAt, investorLevel, tick',
    })
    this.version(2).stores({
      saves: '&id, updatedAt, lastPlayedAt, investorLevel, tick, ownerId, profileId',
      gameProfiles: '&id, ownerId, updatedAt, lastPlayedAt, investorLevel',
    }).upgrade(async (transaction) => {
      const savesTable = transaction.table('saves')
      const existingSaves = await savesTable.toArray() as SaveSlotRecord[]
      if (existingSaves.length === 0) return

      const profilesTable = transaction.table('gameProfiles')
      await Promise.all(existingSaves.map(async (record) => {
        // Keep each legacy save slot independent because old slots may use
        // different investor levels, seeds and simulation histories.
        const profileId = `legacy-local-${record.id}`
        const profile: GameProfileRecord = {
          id: profileId,
          ownerId: LEGACY_LOCAL_OWNER_ID,
          name: record.name,
          investorLevel: (record.investorLevel || 'beginner') as InvestorLevel,
          seed: record.seed,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
          lastPlayedAt: record.lastPlayedAt,
        }
        await profilesTable.put(profile)
        await savesTable.put({
          ...record,
          ownerId: LEGACY_LOCAL_OWNER_ID,
          profileId,
        })
      }))
    })
    this.version(3).stores({
      saves: '&id, updatedAt, lastPlayedAt, investorLevel, tick, ownerId, profileId',
      gameProfiles: '&id, ownerId, updatedAt, lastPlayedAt, investorLevel',
      syncQueue: '&id, ownerId, profileId, kind, createdAt',
    })
  }
}

export const livermoreDatabase = new LivermoreDatabase()

export function toSaveSlotMetadata(record: SaveSlotRecord): SaveSlotMetadata {
  const { serializedState: _serializedState, ...metadata } = record
  return metadata
}
