/**
 * Profile-scoped local persistence.
 *
 * Account identity comes from Supabase Auth. Simulation profiles and snapshots
 * remain in IndexedDB until the separate cloud-sync milestone.
 */
import {
  livermoreDatabase,
  type GameProfileRecord,
  type LivermoreDatabase,
  type SaveSlotRecord,
} from './database'
import {
  CONTROLLER_SNAPSHOT_VERSION,
  restoreSimulationControllerState,
  serializeSimulationControllerState,
} from '../engine/persistence'
import type { SimulationControllerState } from '../engine/controller'
import { INVESTOR_PROFILES, type InvestorLevel } from '../engine/trading/wallet'

export interface CreateGameProfileInput {
  name: string
  investorLevel: InvestorLevel
  seed?: string | number
}

export interface ProfileStoreOptions {
  database?: LivermoreDatabase
  now?: () => number
  createId?: () => string
}

function validateOwnerId(ownerId: string): void {
  if (typeof ownerId !== 'string' || !ownerId.trim()) {
    throw new TypeError('Account owner ID must be a non-empty string')
  }
}

function validateProfileName(name: string): string {
  if (typeof name !== 'string' || !name.trim()) {
    throw new TypeError('Game profile name must be a non-empty string')
  }
  const normalized = name.trim()
  if (normalized.length > 32) throw new RangeError('Game profile name cannot exceed 32 characters')
  return normalized
}

function createRandomId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID()
  throw new Error('Secure profile ID generation is unavailable in this browser')
}

export class ProfileStore {
  private readonly database: LivermoreDatabase
  private readonly now: () => number
  private readonly createId: () => string

  constructor(options: ProfileStoreOptions = {}) {
    this.database = options.database ?? livermoreDatabase
    this.now = options.now ?? Date.now
    this.createId = options.createId ?? createRandomId
  }

  async listProfiles(ownerId: string): Promise<GameProfileRecord[]> {
    validateOwnerId(ownerId)
    const profiles = await this.database.gameProfiles.where('ownerId').equals(ownerId).toArray()
    return profiles.sort((a, b) => b.lastPlayedAt - a.lastPlayedAt || b.createdAt - a.createdAt)
  }

  async getProfile(ownerId: string, profileId: string): Promise<GameProfileRecord | undefined> {
    validateOwnerId(ownerId)
    if (!profileId.trim()) throw new TypeError('Game profile ID must be non-empty')
    const profile = await this.database.gameProfiles.get(profileId)
    return profile?.ownerId === ownerId ? profile : undefined
  }

  async createProfile(ownerId: string, input: CreateGameProfileInput): Promise<GameProfileRecord> {
    validateOwnerId(ownerId)
    const name = validateProfileName(input.name)
    if (!(input.investorLevel in INVESTOR_PROFILES)) throw new TypeError('Unknown investor level')
    const timestamp = this.now()
    if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new RangeError('Profile timestamp is invalid')
    const id = `gp-${this.createId()}`
    const profile: GameProfileRecord = {
      id,
      ownerId,
      name,
      investorLevel: input.investorLevel,
      seed: input.seed ?? `livermore-${id}`,
      createdAt: timestamp,
      updatedAt: timestamp,
      lastPlayedAt: timestamp,
    }
    await this.database.gameProfiles.add(profile)
    return profile
  }

  async renameProfile(ownerId: string, profileId: string, name: string): Promise<GameProfileRecord> {
    const current = await this.getProfile(ownerId, profileId)
    if (!current) throw new Error('Game profile not found')
    const updated = { ...current, name: validateProfileName(name), updatedAt: this.now() }
    await this.database.gameProfiles.put(updated)
    return updated
  }

  async deleteProfile(ownerId: string, profileId: string): Promise<void> {
    const current = await this.getProfile(ownerId, profileId)
    if (!current) throw new Error('Game profile not found')
    await this.database.transaction('rw', this.database.gameProfiles, this.database.saves, async () => {
      await this.database.saves.where('profileId').equals(profileId).delete()
      await this.database.gameProfiles.delete(profileId)
    })
  }

  async loadController(ownerId: string, profileId: string): Promise<SimulationControllerState | undefined> {
    const profile = await this.getProfile(ownerId, profileId)
    if (!profile) throw new Error('Game profile not found or does not belong to this account')
    const saveId = `profile-save:${profileId}`
    const record = await this.database.saves.get(saveId)
    if (!record) {
      await this.database.gameProfiles.update(profileId, { lastPlayedAt: this.now() })
      return undefined
    }
    if (record.ownerId !== ownerId || record.profileId !== profileId) {
      throw new Error('Saved simulation ownership does not match the selected profile')
    }
    const state = restoreSimulationControllerState(record.serializedState)
    const timestamp = this.now()
    await this.database.saves.update(saveId, { lastPlayedAt: timestamp })
    await this.database.gameProfiles.update(profileId, { lastPlayedAt: timestamp })
    return state
  }

  async saveController(ownerId: string, profileId: string, state: SimulationControllerState): Promise<void> {
    await this.saveSerialized(ownerId, profileId, serializeSimulationControllerState(state))
  }

  async saveSerialized(ownerId: string, profileId: string, serializedState: string): Promise<void> {
    const profile = await this.getProfile(ownerId, profileId)
    if (!profile) throw new Error('Game profile not found or does not belong to this account')
    const state = restoreSimulationControllerState(serializedState)
    const normalized = serializeSimulationControllerState(state)
    const timestamp = this.now()
    const id = `profile-save:${profileId}`
    const existing = await this.database.saves.get(id)
    if (existing && (existing.ownerId !== ownerId || existing.profileId !== profileId)) {
      throw new Error('Refusing to overwrite a save owned by another account or profile')
    }
    const record: SaveSlotRecord = {
      id,
      name: profile.name,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
      lastPlayedAt: timestamp,
      snapshotVersion: CONTROLLER_SNAPSHOT_VERSION,
      tick: state.game.tick,
      seed: state.game.seed,
      investorLevel: state.tradingAccount.wallet.investorLevel,
      serializedState: normalized,
      ownerId,
      profileId,
    }
    await this.database.saves.put(record)
    await this.database.gameProfiles.update(profileId, { updatedAt: timestamp, lastPlayedAt: timestamp })
  }
}

export const profileStore = new ProfileStore()
