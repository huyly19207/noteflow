import type { FolderDTO, MetadataMutation, NoteDTO } from '@note/shared-types';
import { CURRENT_LOCAL_SCHEMA_VERSION } from '@note/sync-engine';

/**
 * Minimal async SQLite interface compatible with expo-sqlite v15 (`SQLiteDatabase`)
 * and testable in Node without a native device runtime.
 */
export interface MobileSqlDriver {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params?: unknown[]): Promise<unknown>;
  getAllAsync<T>(sql: string, params?: unknown[]): Promise<T[]>;
  getFirstAsync<T>(sql: string, params?: unknown[]): Promise<T | null>;
}

const DB_FILE = 'noteflow_mobile.db';

/**
 * Offline-first SQLite repository for iOS & Android.
 * Handles schema migrations, workspace cache hydration, deduplicated offline sync queue,
 * and secure local wipe on logout.
 */
export class MobileSqliteStore {
  private driver: MobileSqlDriver | null = null;
  private initialized = false;

  constructor(driver?: MobileSqlDriver) {
    this.driver = driver ?? null;
  }

  private async ensureReady(): Promise<MobileSqlDriver> {
    if (!this.driver) {
      const sqlite = await import('expo-sqlite');
      this.driver = (await sqlite.openDatabaseAsync(DB_FILE)) as unknown as MobileSqlDriver;
    }

    if (!this.initialized) {
      await this.driver.execAsync(`
        CREATE TABLE IF NOT EXISTS meta (
          key TEXT PRIMARY KEY NOT NULL,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS folders (
          id TEXT PRIMARY KEY NOT NULL,
          workspace_id TEXT NOT NULL,
          json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS notes (
          id TEXT PRIMARY KEY NOT NULL,
          workspace_id TEXT NOT NULL,
          json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sync_queue (
          client_mutation_id TEXT PRIMARY KEY NOT NULL,
          workspace_id TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT NOT NULL,
          json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_notes_ws ON notes(workspace_id, updated_at);
        CREATE INDEX IF NOT EXISTS idx_queue_ws ON sync_queue(workspace_id, created_at);
      `);

      await this.driver.runAsync(
        `INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`,
        ['schema_version', String(CURRENT_LOCAL_SCHEMA_VERSION)]
      );
      this.initialized = true;
    }

    return this.driver;
  }

  async getMeta(key: string): Promise<string | null> {
    const db = await this.ensureReady();
    const row = await db.getFirstAsync<{ value: string }>(`SELECT value FROM meta WHERE key = ?`, [key]);
    return row?.value ?? null;
  }

  async setMeta(key: string, value: string): Promise<void> {
    const db = await this.ensureReady();
    await db.runAsync(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`, [key, value]);
  }

  async loadWorkspaceCache(workspaceId: string): Promise<{
    folders: FolderDTO[];
    notes: NoteDTO[];
    pendingMutations: MetadataMutation[];
  }> {
    const db = await this.ensureReady();
    const [folderRows, noteRows, queueRows] = await Promise.all([
      db.getAllAsync<{ json: string }>(
        `SELECT json FROM folders WHERE workspace_id = ? ORDER BY updated_at DESC`,
        [workspaceId]
      ),
      db.getAllAsync<{ json: string }>(
        `SELECT json FROM notes WHERE workspace_id = ? ORDER BY updated_at DESC`,
        [workspaceId]
      ),
      db.getAllAsync<{ json: string }>(
        `SELECT json FROM sync_queue WHERE workspace_id = ? ORDER BY created_at ASC`,
        [workspaceId]
      ),
    ]);

    return {
      folders: folderRows.map((r) => JSON.parse(r.json) as FolderDTO),
      notes: noteRows.map((r) => JSON.parse(r.json) as NoteDTO),
      pendingMutations: queueRows.map((r) => JSON.parse(r.json) as MetadataMutation),
    };
  }

  async saveWorkspaceCache(
    workspaceId: string,
    folders: FolderDTO[],
    notes: NoteDTO[]
  ): Promise<void> {
    const db = await this.ensureReady();
    await db.runAsync(`DELETE FROM folders WHERE workspace_id = ?`, [workspaceId]);
    await db.runAsync(`DELETE FROM notes WHERE workspace_id = ?`, [workspaceId]);

    for (const f of folders) {
      await db.runAsync(
        `INSERT OR REPLACE INTO folders (id, workspace_id, json, updated_at) VALUES (?, ?, ?, ?)`,
        [f.id, workspaceId, JSON.stringify(f), f.updatedAt]
      );
    }

    for (const n of notes) {
      await db.runAsync(
        `INSERT OR REPLACE INTO notes (id, workspace_id, json, updated_at) VALUES (?, ?, ?, ?)`,
        [n.id, workspaceId, JSON.stringify(n), n.updatedAt]
      );
    }

    await this.setMeta(`last_synced:${workspaceId}`, new Date().toISOString());
  }

  async upsertLocalNote(note: NoteDTO): Promise<void> {
    const db = await this.ensureReady();
    await db.runAsync(
      `INSERT OR REPLACE INTO notes (id, workspace_id, json, updated_at) VALUES (?, ?, ?, ?)`,
      [note.id, note.workspaceId, JSON.stringify(note), note.updatedAt]
    );
  }

  /**
   * Enqueues an offline mutation, deduplicating older pending mutations for the same entity
   * while preserving the newest clientMutationId for server idempotency.
   */
  async enqueueOfflineMutation(mutation: MetadataMutation): Promise<void> {
    const db = await this.ensureReady();
    await db.runAsync(
      `DELETE FROM sync_queue WHERE workspace_id = ? AND entity_type = ? AND entity_id = ?`,
      [mutation.workspaceId, mutation.entityType, mutation.entityId]
    );
    await db.runAsync(
      `INSERT OR REPLACE INTO sync_queue (client_mutation_id, workspace_id, entity_type, entity_id, json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        mutation.clientMutationId,
        mutation.workspaceId,
        mutation.entityType,
        mutation.entityId,
        JSON.stringify(mutation),
        mutation.clientTimestamp,
      ]
    );
  }

  async getPendingMutations(workspaceId: string): Promise<MetadataMutation[]> {
    const db = await this.ensureReady();
    const rows = await db.getAllAsync<{ json: string }>(
      `SELECT json FROM sync_queue WHERE workspace_id = ? ORDER BY created_at ASC`,
      [workspaceId]
    );
    return rows.map((r) => JSON.parse(r.json) as MetadataMutation);
  }

  async removeAppliedMutations(mutationIds: string[]): Promise<void> {
    if (mutationIds.length === 0) return;
    const db = await this.ensureReady();
    for (const id of mutationIds) {
      await db.runAsync(`DELETE FROM sync_queue WHERE client_mutation_id = ?`, [id]);
    }
  }

  /**
   * Security: Wipes all cached notes, folders, and pending mutations on logout / session revocation.
   */
  async wipeAllLocalData(): Promise<void> {
    const db = await this.ensureReady();
    await db.execAsync(`DELETE FROM notes; DELETE FROM folders; DELETE FROM sync_queue;`);
  }
}

export const mobileDb = new MobileSqliteStore();
