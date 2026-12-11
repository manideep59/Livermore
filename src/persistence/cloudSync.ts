/**
 * Local-first cloud synchronization. The simulation engine never imports this
 * module; callers persist to IndexedDB first and then enqueue cloud work.
 */
import { requireSupabase } from '../auth/supabaseClient'
import { livermoreDatabase, type GameProfileRecord, type SaveSlotRecord, type SyncQueueRecord } from './database'
import { restoreSimulationControllerState } from '../engine/persistence'

export interface CloudSyncResult {
  processed: number
  remaining: number
  errors: string[]
}

function queueId(kind: SyncQueueRecord['kind'], ownerId: string, profileId: string): string {
  return `${kind}:${ownerId}:${profileId}`
}

export async function enqueueProfileSync(profile: GameProfileRecord): Promise<void> {
  await livermoreDatabase.syncQueue.put({
    id: queueId('profile', profile.ownerId, profile.id),
    ownerId: profile.ownerId,
    profileId: profile.id,
    kind: 'profile',
    createdAt: Date.now(),
    attempts: 0,
  })
}


export async function enqueueProfileDelete(ownerId: string, profileId: string): Promise<void> {
  await livermoreDatabase.syncQueue.put({
    id: queueId('delete', ownerId, profileId), ownerId, profileId,
    kind: 'delete', createdAt: Date.now(), attempts: 0,
  })
}

export async function enqueueSnapshotSync(ownerId: string, profileId: string): Promise<void> {
  const profile = await livermoreDatabase.gameProfiles.get(profileId)
  await livermoreDatabase.syncQueue.put({
    id: queueId('snapshot', ownerId, profileId),
    ownerId,
    profileId,
    kind: 'snapshot',
    createdAt: Date.now(),
    attempts: 0,
    // Keep the expected revision from the moment this local snapshot was queued.
    // A retry must not silently adopt a newer remote revision after a conflict.
    expectedRevision: profile?.cloudRevision ?? 0,
  })
}

async function pushProfile(profile: GameProfileRecord): Promise<void> {
  const client = requireSupabase()
  const { error } = await client.from('game_profiles').upsert({
    id: profile.id,
    owner_id: profile.ownerId,
    name: profile.name,
    investor_level: profile.investorLevel,
    seed: profile.seed,
    created_at_ms: profile.createdAt,
    updated_at_ms: profile.updatedAt,
    last_played_at_ms: profile.lastPlayedAt,
  }, { onConflict: 'id' })
  if (error) throw error
}

async function pushSnapshot(profile: GameProfileRecord, save: SaveSlotRecord, expectedRevision: number): Promise<void> {
  const client = requireSupabase()
  const { data, error } = await client.rpc('save_game_profile_snapshot', {
    p_profile_id: profile.id,
    p_expected_revision: expectedRevision,
    p_snapshot_version: save.snapshotVersion,
    p_tick: save.tick,
    p_seed: save.seed,
    p_serialized_state: save.serializedState,
    p_updated_at_ms: save.updatedAt,
  })
  if (error) throw error
  const revision = Number(data)
  if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('Cloud snapshot returned an invalid revision')
  await livermoreDatabase.gameProfiles.update(profile.id, { cloudRevision: revision })
}

/** Process queued work in order. Failures remain queued for a later retry. */
export async function flushCloudSync(ownerId: string): Promise<CloudSyncResult> {
  const queue = await livermoreDatabase.syncQueue.where('ownerId').equals(ownerId).sortBy('createdAt')
  const result: CloudSyncResult = { processed: 0, remaining: queue.length, errors: [] }
  for (const item of queue) {
    try {
      if (item.kind === 'delete') {
        const client = requireSupabase()
        const { error } = await client.from('game_profiles').delete().eq('id', item.profileId).eq('owner_id', ownerId)
        if (error) throw error
        await livermoreDatabase.syncQueue.delete(item.id)
        result.processed += 1
        continue
      }
      const profile = await livermoreDatabase.gameProfiles.get(item.profileId)
      if (!profile || profile.ownerId !== ownerId) {
        await livermoreDatabase.syncQueue.delete(item.id)
        result.processed += 1
        continue
      }
      await pushProfile(profile)
      if (item.kind === 'snapshot') {
        const save = await livermoreDatabase.saves.get(`profile-save:${profile.id}`)
        if (save) {
          if (save.ownerId !== ownerId || save.profileId !== profile.id) throw new Error('Local save ownership mismatch; cloud upload refused')
          await pushSnapshot(profile, save, item.expectedRevision ?? profile.cloudRevision ?? 0)
        }
      }
      await livermoreDatabase.syncQueue.delete(item.id)
      result.processed += 1
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Cloud synchronization failed'
      result.errors.push(message)
      await livermoreDatabase.syncQueue.update(item.id, { attempts: item.attempts + 1, lastError: message })
      // Preserve ordering: later snapshots may depend on this profile/revision.
      break
    }
  }
  result.remaining = await livermoreDatabase.syncQueue.where('ownerId').equals(ownerId).count()
  return result
}

/** Pull cloud-only profiles onto this device without overwriting local saves. */
export async function restoreCloudProfiles(ownerId: string): Promise<GameProfileRecord[]> {
  const client = requireSupabase()
  const { data, error } = await client.from('game_profiles')
    .select('id,owner_id,name,investor_level,seed,created_at_ms,updated_at_ms,last_played_at_ms')
    .eq('owner_id', ownerId)
  if (error) throw error
  const restored: GameProfileRecord[] = []
  for (const row of data ?? []) {
    if (row.owner_id !== ownerId) continue
    const profile: GameProfileRecord = {
      id: row.id,
      ownerId,
      name: row.name,
      investorLevel: row.investor_level,
      seed: row.seed,
      createdAt: row.created_at_ms,
      updatedAt: row.updated_at_ms,
      lastPlayedAt: row.last_played_at_ms,
    }
    const { data: cloudSnapshot } = await client.from('game_profile_snapshots')
      .select('revision').eq('profile_id', profile.id).eq('owner_id', ownerId).maybeSingle()
    if (cloudSnapshot?.revision) profile.cloudRevision = cloudSnapshot.revision
    const existing = await livermoreDatabase.gameProfiles.get(profile.id)
    if (!existing) await livermoreDatabase.gameProfiles.add(profile)
    else await livermoreDatabase.gameProfiles.update(profile.id, { cloudRevision: profile.cloudRevision })
    restored.push(existing ? { ...existing, cloudRevision: profile.cloudRevision } : profile)
  }
  return restored
}

/** Restore a cloud snapshot only when this device has no local snapshot. */
export async function restoreCloudSnapshot(ownerId: string, profileId: string): Promise<boolean> {
  const localProfile = await livermoreDatabase.gameProfiles.get(profileId)
  if (!localProfile || localProfile.ownerId !== ownerId) throw new Error('Profile does not belong to this account')
  const localSaveId = `profile-save:${profileId}`
  const localSave = await livermoreDatabase.saves.get(localSaveId)
  const client = requireSupabase()
  const { data, error } = await client.from('game_profile_snapshots')
    .select('snapshot_version,tick,seed,serialized_state,revision,updated_at_ms')
    .eq('profile_id', profileId)
    .eq('owner_id', ownerId)
    .maybeSingle()
  if (error) throw error
  if (!data) return false
  if (localSave && localSave.updatedAt >= data.updated_at_ms) {
    await livermoreDatabase.gameProfiles.update(profileId, { cloudRevision: data.revision })
    return false
  }
  // Validate the entire serialized controller before it enters IndexedDB.
  const state = restoreSimulationControllerState(data.serialized_state)
  const save: SaveSlotRecord = {
    id: localSaveId,
    name: localProfile.name,
    createdAt: localProfile.createdAt,
    updatedAt: data.updated_at_ms,
    lastPlayedAt: localProfile.lastPlayedAt,
    snapshotVersion: data.snapshot_version,
    tick: state.game.tick,
    seed: data.seed as string | number,
    investorLevel: state.tradingAccount.wallet.investorLevel,
    serializedState: data.serialized_state,
    ownerId,
    profileId,
  }
  await livermoreDatabase.transaction('rw', livermoreDatabase.saves, livermoreDatabase.gameProfiles, async () => {
    if (!(await livermoreDatabase.saves.get(localSaveId))) {
      await livermoreDatabase.saves.add(save)
      await livermoreDatabase.gameProfiles.update(profileId, { cloudRevision: data.revision })
    }
  })
  return true
}

export async function pendingCloudSyncCount(ownerId: string): Promise<number> {
  return livermoreDatabase.syncQueue.where('ownerId').equals(ownerId).count()
}


/** Explicitly import preserved legacy-local profiles into the signed-in account. */
export async function importLegacyProfiles(ownerId: string): Promise<number> {
  const legacyOwner = 'local:legacy'
  const legacyProfiles = await livermoreDatabase.gameProfiles.where('ownerId').equals(legacyOwner).toArray()
  let imported = 0
  for (const legacy of legacyProfiles) {
    const targetId = legacy.id
    const existingTarget = await livermoreDatabase.gameProfiles.get(targetId)
    if (existingTarget && existingTarget.ownerId !== ownerId) continue
    const migrated: GameProfileRecord = { ...legacy, ownerId, updatedAt: Date.now() }
    await livermoreDatabase.transaction('rw', livermoreDatabase.gameProfiles, livermoreDatabase.saves, async () => {
      const saves = await livermoreDatabase.saves.where('profileId').equals(legacy.id).toArray()
      await livermoreDatabase.gameProfiles.put(migrated)
      for (const save of saves) {
        const nextSave: SaveSlotRecord = {
          ...save,
          id: `profile-save:${legacy.id}`,
          ownerId,
          profileId: legacy.id,
          name: migrated.name,
          updatedAt: Date.now(),
        }
        await livermoreDatabase.saves.put(nextSave)
        if (save.id !== nextSave.id) await livermoreDatabase.saves.delete(save.id)
      }
      if (saves.length === 0) {
        // The profile remains importable even if its legacy slot had no snapshot.
      }
    })
    await enqueueProfileSync(migrated)
    const migratedSave = await livermoreDatabase.saves.get(`profile-save:${legacy.id}`)
    if (migratedSave) await enqueueSnapshotSync(ownerId, legacy.id)
    imported += 1
  }
  return imported
}


