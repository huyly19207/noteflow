import { migrateLocalSnapshot, type LocalStoreSnapshot } from './migrations.js';

const DB_NAME = 'noteflow_offline_db';
const DB_VERSION = 2;
const STORE_WORKSPACES = 'workspaces';
const STORE_YJS_DOCS = 'yjs_docs';
const LEGACY_LOCALSTORAGE_PREFIX = 'noteflow_offline_snapshot_v2';

export interface OfflineStorageAdapter {
  readonly backend: 'indexeddb' | 'memory';
  getWorkspaceSnapshot(workspaceId: string): Promise<LocalStoreSnapshot | null>;
  saveWorkspaceSnapshot(workspaceId: string, snapshot: LocalStoreSnapshot): Promise<void>;
  getYjsState(noteId: string): Promise<Uint8Array | null>;
  saveYjsState(noteId: string, state: Uint8Array): Promise<void>;
  deleteYjsState(noteId: string): Promise<void>;
  clearAll(): Promise<void>;
}

/**
 * In-memory adapter used in SSR, unit tests, or browsers with IndexedDB disabled.
 */
export class MemoryOfflineStore implements OfflineStorageAdapter {
  public readonly backend = 'memory' as const;
  private readonly workspaces = new Map<string, LocalStoreSnapshot>();
  private readonly yjsDocs = new Map<string, Uint8Array>();

  async getWorkspaceSnapshot(workspaceId: string): Promise<LocalStoreSnapshot | null> {
    const snap = this.workspaces.get(workspaceId);
    return snap ? migrateLocalSnapshot(snap) : null;
  }

  async saveWorkspaceSnapshot(workspaceId: string, snapshot: LocalStoreSnapshot): Promise<void> {
    this.workspaces.set(workspaceId, migrateLocalSnapshot(snapshot));
  }

  async getYjsState(noteId: string): Promise<Uint8Array | null> {
    const bytes = this.yjsDocs.get(noteId);
    return bytes ? new Uint8Array(bytes) : null;
  }

  async saveYjsState(noteId: string, state: Uint8Array): Promise<void> {
    this.yjsDocs.set(noteId, new Uint8Array(state));
  }

  async deleteYjsState(noteId: string): Promise<void> {
    this.yjsDocs.delete(noteId);
  }

  async clearAll(): Promise<void> {
    this.workspaces.clear();
    this.yjsDocs.clear();
  }
}

/**
 * Native browser IndexedDB adapter storing workspace snapshots and binary Yjs CRDT documents.
 * Automatically migrates any legacy localStorage snapshot into IndexedDB on first read.
 */
export class OfflineIndexedDBStore implements OfflineStorageAdapter {
  public readonly backend = 'indexeddb' as const;
  private dbPromise: Promise<IDBDatabase> | null = null;

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_WORKSPACES)) {
          db.createObjectStore(STORE_WORKSPACES);
        }
        if (!db.objectStoreNames.contains(STORE_YJS_DOCS)) {
          db.createObjectStore(STORE_YJS_DOCS);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
    });
    return this.dbPromise;
  }

  private async getRecord<T>(storeName: string, key: string): Promise<T | null> {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  }

  private async putRecord(storeName: string, key: string, value: unknown): Promise<void> {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  private async deleteRecord(storeName: string, key: string): Promise<void> {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async getWorkspaceSnapshot(workspaceId: string): Promise<LocalStoreSnapshot | null> {
    const stored = await this.getRecord<Partial<LocalStoreSnapshot>>(STORE_WORKSPACES, workspaceId);
    if (stored) {
      return migrateLocalSnapshot(stored);
    }

    // One-time transparent migration from legacy localStorage cache
    if (typeof localStorage !== 'undefined') {
      const legacyKey = `${LEGACY_LOCALSTORAGE_PREFIX}:${workspaceId}`;
      const raw = localStorage.getItem(legacyKey);
      if (raw) {
        try {
          const migrated = migrateLocalSnapshot(JSON.parse(raw) as Partial<LocalStoreSnapshot>);
          await this.saveWorkspaceSnapshot(workspaceId, migrated);
          localStorage.removeItem(legacyKey);
          return migrated;
        } catch {
          // Ignore malformed legacy cache
        }
      }
    }

    return null;
  }

  async saveWorkspaceSnapshot(workspaceId: string, snapshot: LocalStoreSnapshot): Promise<void> {
    await this.putRecord(STORE_WORKSPACES, workspaceId, migrateLocalSnapshot(snapshot));
  }

  async getYjsState(noteId: string): Promise<Uint8Array | null> {
    const raw = await this.getRecord<Uint8Array | ArrayBuffer>(STORE_YJS_DOCS, noteId);
    if (!raw) return null;
    return raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  }

  async saveYjsState(noteId: string, state: Uint8Array): Promise<void> {
    await this.putRecord(STORE_YJS_DOCS, noteId, new Uint8Array(state));
  }

  async deleteYjsState(noteId: string): Promise<void> {
    await this.deleteRecord(STORE_YJS_DOCS, noteId);
  }

  /**
   * Security: Clears all cached workspaces, Yjs CRDT docs, and legacy localStorage keys on logout.
   */
  async clearAll(): Promise<void> {
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_WORKSPACES, STORE_YJS_DOCS], 'readwrite');
      tx.objectStore(STORE_WORKSPACES).clear();
      tx.objectStore(STORE_YJS_DOCS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    if (typeof localStorage !== 'undefined') {
      const toRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith(LEGACY_LOCALSTORAGE_PREFIX)) {
          toRemove.push(key);
        }
      }
      for (const k of toRemove) localStorage.removeItem(k);
    }
  }
}

export function createOfflineStore(): OfflineStorageAdapter {
  if (typeof indexedDB !== 'undefined') {
    return new OfflineIndexedDBStore();
  }
  return new MemoryOfflineStore();
}
