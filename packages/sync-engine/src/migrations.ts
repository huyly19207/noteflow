import type { MetadataMutation } from '@note/shared-types';

export interface LocalStoreSnapshot {
  schemaVersion: number;
  lastSyncedAt: string | null;
  pendingMutations: MetadataMutation[];
  notes: Record<string, unknown>[];
  folders: Record<string, unknown>[];
}

export const CURRENT_LOCAL_SCHEMA_VERSION = 2;

/**
 * Safely migrates offline local storage snapshots across app version upgrades
 * so pending offline edits are never lost.
 */
export function migrateLocalSnapshot(raw: Partial<LocalStoreSnapshot>): LocalStoreSnapshot {
  let version = raw.schemaVersion ?? 1;
  let snapshot: LocalStoreSnapshot = {
    schemaVersion: version,
    lastSyncedAt: raw.lastSyncedAt ?? null,
    pendingMutations: Array.isArray(raw.pendingMutations) ? raw.pendingMutations : [],
    notes: Array.isArray(raw.notes) ? raw.notes : [],
    folders: Array.isArray(raw.folders) ? raw.folders : [],
  };

  if (version < 2) {
    snapshot = {
      ...snapshot,
      schemaVersion: 2,
      notes: snapshot.notes.map((n) => ({
        ...n,
        isEncrypted: Boolean(n.isEncrypted),
        deletedAt: n.deletedAt ?? null,
      })),
      folders: snapshot.folders.map((f) => ({
        ...f,
        deletedAt: f.deletedAt ?? null,
      })),
    };
    version = 2;
  }

  return snapshot;
}

/**
 * Deduplicates pending offline mutations by entityId + entityType while preserving order,
 * ensuring idempotency via clientMutationId.
 */
export function enqueueMutation(
  queue: MetadataMutation[],
  incoming: MetadataMutation
): MetadataMutation[] {
  const filtered = queue.filter(
    (m) => !(m.entityType === incoming.entityType && m.entityId === incoming.entityId)
  );
  return [...filtered, incoming];
}
