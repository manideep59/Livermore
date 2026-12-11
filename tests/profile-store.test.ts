import { describe, expect, it } from 'vitest'
import { createInitialGameState } from '../src/engine/state'
import { createSimulationController } from '../src/engine/controller'
import { ProfileStore } from '../src/persistence/profileStore'
import type { GameProfileRecord, SaveSlotRecord, LivermoreDatabase } from '../src/persistence/database'

class MemoryTable<T extends { id: string }> {
  records = new Map<string, T>()
  async get(id: string) { return this.records.get(id) }
  async add(record: T) {
    if (this.records.has(record.id)) throw new Error('Duplicate key')
    this.records.set(record.id, structuredClone(record))
    return record.id
  }
  async put(record: T) { this.records.set(record.id, structuredClone(record)); return record.id }
  async update(id: string, changes: Partial<T>) {
    const current = this.records.get(id)
    if (!current) return 0
    this.records.set(id, { ...current, ...changes })
    return 1
  }
  async delete(id: string) { this.records.delete(id) }
  where(field: string) {
    return {
      equals: (value: unknown) => ({
        toArray: async () => [...this.records.values()].filter((record) => (record as unknown as Record<string, unknown>)[field] === value),
        sortBy: async (sortField: string) => [...this.records.values()]
          .filter((record) => (record as unknown as Record<string, unknown>)[field] === value)
          .sort((a, b) => Number((a as unknown as Record<string, unknown>)[sortField]) - Number((b as unknown as Record<string, unknown>)[sortField])),
        delete: async () => {
          for (const [id, record] of this.records) {
            if ((record as unknown as Record<string, unknown>)[field] === value) this.records.delete(id)
          }
        },
      }),
    }
  }
}

function memoryDatabase() {
  const saves = new MemoryTable<SaveSlotRecord>()
  const gameProfiles = new MemoryTable<GameProfileRecord>()
  return {
    saves,
    gameProfiles,
    transaction: async (_mode: string, _profiles: unknown, _saves: unknown, operation: () => Promise<void>) => operation(),
  } as unknown as LivermoreDatabase
}

describe('profile-scoped persistence', () => {
  it('keeps game profiles isolated by authenticated account owner', async () => {
    const database = memoryDatabase()
    let id = 0
    const store = new ProfileStore({ database, now: () => 1000, createId: () => `id-${++id}` })
    await store.createProfile('user-a', { name: 'Main', investorLevel: 'beginner' })
    await store.createProfile('user-b', { name: 'Private', investorLevel: 'master' })

    expect((await store.listProfiles('user-a')).map((profile) => profile.name)).toEqual(['Main'])
    expect((await store.listProfiles('user-b')).map((profile) => profile.name)).toEqual(['Private'])
  })

  it('saves and restores a simulation independently for each game profile', async () => {
    const database = memoryDatabase()
    let id = 0
    const store = new ProfileStore({ database, now: () => 2000, createId: () => `id-${++id}` })
    const first = await store.createProfile('user-a', { name: 'Beginner run', investorLevel: 'beginner', seed: 'profile-a' })
    const second = await store.createProfile('user-a', { name: 'Master run', investorLevel: 'master', seed: 'profile-b' })
    const firstState = createSimulationController(createInitialGameState('profile-a'))
    const secondState = createSimulationController(createInitialGameState('profile-b'))

    await store.saveController('user-a', first.id, firstState)
    await store.saveController('user-a', second.id, secondState)

    expect(await store.loadController('user-a', first.id)).toEqual(firstState)
    expect(await store.loadController('user-a', second.id)).toEqual(secondState)
    await expect(store.loadController('user-b', first.id)).rejects.toThrow(/does not belong/)
  })

  it('renames and deletes only the selected profile and its save', async () => {
    const database = memoryDatabase()
    const store = new ProfileStore({ database, now: () => 3000, createId: () => 'only-id' })
    const profile = await store.createProfile('user-a', { name: 'Old name', investorLevel: 'standard' })
    await store.saveController('user-a', profile.id, createSimulationController(createInitialGameState('delete-test')))

    expect((await store.renameProfile('user-a', profile.id, 'New name')).name).toBe('New name')
    await store.deleteProfile('user-a', profile.id)
    expect(await store.getProfile('user-a', profile.id)).toBeUndefined()
    expect(await database.saves.get(`profile-save:${profile.id}`)).toBeUndefined()
  })

  it('rejects invalid names and cross-account access', async () => {
    const store = new ProfileStore({ database: memoryDatabase(), createId: () => 'id' })
    await expect(store.createProfile('user-a', { name: ' ', investorLevel: 'beginner' })).rejects.toThrow(/name/)
    const profile = await store.createProfile('user-a', { name: 'Owned', investorLevel: 'beginner' })
    await expect(store.renameProfile('user-b', profile.id, 'Stolen')).rejects.toThrow(/not found/)
    await expect(store.deleteProfile('user-b', profile.id)).rejects.toThrow(/not found/)
  })
})
