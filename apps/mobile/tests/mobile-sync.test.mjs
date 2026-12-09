import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MobileSqliteStore } from '../src/storage/sqlite-store.ts';
import {
  clearMobileTokens,
  getMobileAccessToken,
  getStoredMobileRefreshToken,
  setMobileTokens,
} from '../src/storage/secure-auth.ts';

function createNodeSqliteDriver() {
  const db = new DatabaseSync(':memory:');
  return {
    async execAsync(sql) {
      db.exec(sql);
    },
    async runAsync(sql, params = []) {
      const stmt = db.prepare(sql);
      return stmt.run(...params);
    },
    async getAllAsync(sql, params = []) {
      const stmt = db.prepare(sql);
      return stmt.all(...params);
    },
    async getFirstAsync(sql, params = []) {
      const stmt = db.prepare(sql);
      return stmt.get(...params) ?? null;
    },
  };
}

test('MobileSqliteStore persists workspace cache, deduplicates offline queue, and wipes on logout', async () => {
  const store = new MobileSqliteStore(createNodeSqliteDriver());
  const wsId = 'ws-mobile-1';
  const now = new Date().toISOString();

  await store.saveWorkspaceCache(
    wsId,
    [
      {
        id: 'f1',
        workspaceId: wsId,
        parentId: null,
        name: 'Ghi chú Di động',
        icon: '📁',
        color: '#6366F1',
        sortOrder: 0,
        version: 1,
        deletedAt: null,
        updatedAt: now,
      },
    ],
    [
      {
        id: 'n1',
        workspaceId: wsId,
        folderId: 'f1',
        authorId: 'u1',
        title: 'Ghi chú Tiếng Việt Telex',
        blocks: [{ id: 'b1', type: 'paragraph', content: 'Kiểm thử bộ gõ tiếng Việt [[Liên kết]] #di-dong' }],
        plainText: 'Kiểm thử bộ gõ tiếng Việt [[Liên kết]] #di-dong',
        tags: ['di-dong'],
        isEncrypted: false,
        isPinned: false,
        isArchived: false,
        publicToken: null,
        version: 1,
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
      },
    ]
  );

  // Enqueue two offline mutations for the same note -> must deduplicate to latest clientMutationId
  await store.enqueueOfflineMutation({
    clientMutationId: 'mut-old',
    entityType: 'note',
    operation: 'upsert',
    entityId: 'n1',
    workspaceId: wsId,
    clientTimestamp: now,
    payload: { title: 'Bản nháp 1' },
  });
  await store.enqueueOfflineMutation({
    clientMutationId: 'mut-new',
    entityType: 'note',
    operation: 'upsert',
    entityId: 'n1',
    workspaceId: wsId,
    clientTimestamp: new Date(Date.now() + 1000).toISOString(),
    payload: { title: 'Bản nháp 2' },
  });

  const cache = await store.loadWorkspaceCache(wsId);
  assert.equal(cache.folders.length, 1);
  assert.equal(cache.notes.length, 1);
  assert.equal(cache.notes[0].title, 'Ghi chú Tiếng Việt Telex');
  assert.equal(cache.pendingMutations.length, 1);
  assert.equal(cache.pendingMutations[0].clientMutationId, 'mut-new');

  // Removing applied mutations empties queue
  await store.removeAppliedMutations(['mut-new']);
  assert.equal((await store.getPendingMutations(wsId)).length, 0);

  // Security wipe on logout clears all cached notes & folders
  await store.wipeAllLocalData();
  const afterWipe = await store.loadWorkspaceCache(wsId);
  assert.equal(afterWipe.notes.length, 0);
  assert.equal(afterWipe.folders.length, 0);
});

test('Mobile SecureAuth keeps access token in RAM and clears tokens on logout', async () => {
  await setMobileTokens('access-123', 'refresh-456');
  assert.equal(getMobileAccessToken(), 'access-123');
  assert.equal(await getStoredMobileRefreshToken(), 'refresh-456');

  await clearMobileTokens();
  assert.equal(getMobileAccessToken(), null);
  assert.equal(await getStoredMobileRefreshToken(), null);
});

test('Desktop Tauri v2 configuration & least-privilege capability manifest are valid', () => {
  const tauriDir = path.resolve(import.meta.dirname, '../../desktop/src-tauri');
  const conf = JSON.parse(fs.readFileSync(path.join(tauriDir, 'tauri.conf.json'), 'utf8'));
  const cap = JSON.parse(fs.readFileSync(path.join(tauriDir, 'capabilities/default.json'), 'utf8'));

  assert.equal(conf.build.frontendDist, '../../web/out');
  assert.ok(conf.app.security.csp.includes("default-src 'self'"));
  assert.ok(fs.existsSync(path.join(tauriDir, 'Cargo.toml')));
  assert.ok(fs.existsSync(path.join(tauriDir, 'src/lib.rs')));
  assert.ok(fs.existsSync(path.join(tauriDir, 'src/main.rs')));
  assert.deepEqual(cap.windows, ['main']);
});
