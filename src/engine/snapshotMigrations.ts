/**
 * Explicit snapshot migration pipeline.
 *
 * No historical snapshot format is guessed. A migration must be registered
 * for every version transition before an older snapshot can be restored.
 */
export type SnapshotMigration = (snapshot: Record<string, unknown>) => Record<string, unknown>
export type SnapshotMigrationRegistry = Readonly<Record<number, SnapshotMigration>>

export function migrateControllerSnapshot(
  input: unknown,
  currentVersion: number,
  migrations: SnapshotMigrationRegistry = {},
): unknown {
  if (!Number.isSafeInteger(currentVersion) || currentVersion < 1) {
    throw new RangeError('Current snapshot version must be a positive safe integer')
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Controller snapshot must be an object')
  }

  let snapshot = input as Record<string, unknown>
  let version = snapshot.snapshotVersion
  if (!Number.isSafeInteger(version) || (version as number) < 0) {
    throw new TypeError('Controller snapshot version must be a non-negative integer')
  }

  while ((version as number) < currentVersion) {
    const migration = migrations[version as number]
    if (!migration) {
      throw new Error(`No controller snapshot migration registered for version ${String(version)}`)
    }
    snapshot = migration(snapshot)
    const nextVersion = snapshot.snapshotVersion
    if (!Number.isSafeInteger(nextVersion) || nextVersion !== (version as number) + 1) {
      throw new Error('Snapshot migration must advance exactly one version')
    }
    version = nextVersion
  }

  if (version !== currentVersion) {
    throw new Error(`Unsupported controller snapshot version: ${String(version)}`)
  }
  return snapshot
}
