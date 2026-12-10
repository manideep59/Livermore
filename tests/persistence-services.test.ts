import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSimulationController, advanceControllerByMinutes } from '../src/engine/controller'
import { createInitialGameState } from '../src/engine/state'
import { restoreSimulationControllerState, serializeSimulationControllerState } from '../src/engine/persistence'
import { createAutoSaveScheduler } from '../src/persistence/autoSave'
import { migrateControllerSnapshot } from '../src/engine/snapshotMigrations'
import { SaveStore } from '../src/persistence/saveStore'
import type { SaveSlotRecord } from '../src/persistence/database'
import type { LivermoreDatabase } from '../src/persistence/database'

class MemorySaveTable {
  records = new Map<string, SaveSlotRecord>()

  async get(id: string) { return this.records.get(id) }
  async put(record: SaveSlotRecord) { this.records.set(record.id, structuredClone(record)); return record.id }
  async update(id: string, changes: Partial<SaveSlotRecord>) {
    const current = this.records.get(id)
    if (!current) return 0
    this.records.set(id, { ...current, ...changes })
    return 1
  }
  async delete(id: string) { this.records.delete(id) }
  orderBy(_field: string) {
    return {
      reverse: () => ({
        toArray: async () => [...this.records.values()].sort((a, b) => b.updatedAt - a.updatedAt),
      }),
    }
  }
}

function createMemoryDatabase() {
  return { saves: new MemorySaveTable(), close: vi.fn() } as unknown as LivermoreDatabase
}

describe('local save store', () => {
  let database: LivermoreDatabase
  let store: SaveStore
  let now: number

  beforeEach(() => {
    database = createMemoryDatabase()
    now = 1_800_000_000_000
    store = new SaveStore({ database, now: () => now })
  })

  it('creates, lists, loads, renames and deletes independent save slots', async () => {
    const state = createSimulationController(createInitialGameState('save-store'))
    const created = await store.save('slot-a', 'Main run', state)
    expect(created.name).toBe('Main run')
    expect(created.seed).toBe('save-store')
    expect((await store.listSaveSlots())).toHaveLength(1)

    const loaded = await store.load('slot-a')
    expect(loaded).toEqual(state)
    expect(await store.getSaveSlot('slot-a')).toMatchObject({ id: 'slot-a', lastPlayedAt: now })

    now += 1000
    const renamed = await store.rename('slot-a', 'Renamed run')
    expect(renamed.name).toBe('Renamed run')
    await store.save('slot-b', 'Second run', advanceControllerByMinutes(state, 5))
    expect((await store.listSaveSlots()).map((slot) => slot.id)).toEqual(['slot-b', 'slot-a'])

    await store.delete('slot-a')
    expect(await store.getSaveSlot('slot-a')).toBeUndefined()
    expect((await store.listSaveSlots()).map((slot) => slot.id)).toEqual(['slot-b'])
  })

  it('preserves slot creation time when overwriting a save', async () => {
    const state = createSimulationController(createInitialGameState('overwrite'))
    const first = await store.save('slot-a', 'Run', state)
    now += 500
    const second = await store.save('slot-a', 'Run updated', advanceControllerByMinutes(state, 2))
    expect(second.createdAt).toBe(first.createdAt)
    expect(second.updatedAt).toBe(now)
  })

  it('rejects invalid names, missing slots and corrupted snapshots', async () => {
    const state = createSimulationController(createInitialGameState('invalid-save'))
    await expect(store.save('slot-a', '   ', state)).rejects.toThrow(/name/)
    await expect(store.load('missing')).rejects.toThrow(/not found/)
    const table = (database as unknown as { saves: MemorySaveTable }).saves
    table.records.set('bad', {
      id: 'bad', name: 'Bad', createdAt: now, updatedAt: now, lastPlayedAt: now,
      snapshotVersion: 1, tick: 0, seed: 'bad', investorLevel: 'beginner',
      serializedState: '{broken',
    })
    await expect(store.load('bad')).rejects.toThrow(/valid JSON/)
  })

  it('validates serialized snapshots before writing them', async () => {
    await expect(store.saveSerialized('slot-a', 'Invalid', '{broken')).rejects.toThrow(/valid JSON/)
    expect(await store.listSaveSlots()).toHaveLength(0)
  })
})

describe('autosave scheduler', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('debounces updates and saves the latest complete controller snapshot', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const state = createSimulationController(createInitialGameState('autosave'))
    const scheduler = createAutoSaveScheduler({ delayMs: 100, save })

    scheduler.schedule('slot-a', 'Autosave', state)
    scheduler.schedule('slot-a', 'Autosave', advanceControllerByMinutes(state, 3))
    await vi.advanceTimersByTimeAsync(100)

    expect(save).toHaveBeenCalledTimes(1)
    expect(restoreSimulationControllerState(save.mock.calls[0][2])).toEqual(
      advanceControllerByMinutes(state, 3),
    )
    scheduler.dispose()
  })

  it('flushes pending changes immediately and can cancel scheduled work', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const state = createSimulationController(createInitialGameState('autosave-flush'))
    const scheduler = createAutoSaveScheduler({ delayMs: 500, save })

    scheduler.schedule('slot-a', 'Autosave', state)
    await scheduler.flush()
    expect(save).toHaveBeenCalledTimes(1)

    scheduler.schedule('slot-a', 'Autosave', state)
    scheduler.cancel()
    await vi.advanceTimersByTimeAsync(500)
    expect(save).toHaveBeenCalledTimes(1)
    scheduler.dispose()
  })

  it('reports storage failures without permanently blocking later saves', async () => {
    const onError = vi.fn()
    const save = vi.fn()
      .mockRejectedValueOnce(new Error('disk unavailable'))
      .mockResolvedValueOnce(undefined)
    const state = createSimulationController(createInitialGameState('autosave-error'))
    const scheduler = createAutoSaveScheduler({ delayMs: 10, save, onError })

    scheduler.schedule('slot-a', 'Autosave', state)
    await expect(scheduler.flush()).rejects.toThrow('disk unavailable')
    await expect(scheduler.flush()).resolves.toBeUndefined()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledTimes(2)
    scheduler.dispose()
  })
})

describe('snapshot migrations', () => {
  it('applies each registered migration in sequence', () => {
    const migrated = migrateControllerSnapshot(
      { snapshotVersion: 0, state: { old: true } },
      2,
      {
        0: (snapshot) => ({ ...snapshot, snapshotVersion: 1, state: { value: 1 } }),
        1: (snapshot) => ({ ...snapshot, snapshotVersion: 2 }),
      },
    )
    expect(migrated).toMatchObject({ snapshotVersion: 2, state: { value: 1 } })
  })

  it('rejects missing or incorrectly advancing migrations', () => {
    expect(() => migrateControllerSnapshot({ snapshotVersion: 0 }, 1)).toThrow(/No .* migration/)
    expect(() => migrateControllerSnapshot(
      { snapshotVersion: 0 }, 1,
      { 0: (snapshot) => snapshot },
    )).toThrow(/advance exactly one version/)
  })

  it('round-trips the current snapshot version unchanged', () => {
    const state = createSimulationController(createInitialGameState('migration-current'))
    const serialized = serializeSimulationControllerState(state)
    expect(restoreSimulationControllerState(serialized)).toEqual(state)
  })

  it('applies a registered migration during controller restoration', () => {
    const state = createSimulationController(createInitialGameState('migration-restore'))
    const snapshot = JSON.parse(serializeSimulationControllerState(state)) as Record<string, unknown>
    snapshot.snapshotVersion = 0
    const restored = restoreSimulationControllerState(JSON.stringify(snapshot), {
      0: (legacy: Record<string, unknown>) => ({ ...legacy, snapshotVersion: 1 }),
    })
    expect(restored).toEqual(state)
  })
})
