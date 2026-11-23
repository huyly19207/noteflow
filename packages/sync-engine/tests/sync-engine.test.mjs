import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import {
  createYjsDoc,
  writeBlocksToYDoc,
  readBlocksFromYDoc,
  encryptVaultPayload,
  decryptVaultPayload,
  generateRecoveryKey,
  migrateLocalSnapshot,
  enqueueMutation,
  CURRENT_LOCAL_SCHEMA_VERSION,
} from '../dist/index.js';

test('Yjs CRDT offline updates converge identically regardless of merge order', () => {
  const docA = createYjsDoc();
  const docB = createYjsDoc();

  const textA = docA.getText('content');
  const textB = docB.getText('content');

  // Offline edits on two devices
  textA.insert(0, 'Hello ');
  textB.insert(0, 'World!');

  const updateA = Y.encodeStateAsUpdate(docA);
  const updateB = Y.encodeStateAsUpdate(docB);

  // Merge in opposite orders
  Y.applyUpdate(docA, updateB);
  Y.applyUpdate(docB, updateA);

  assert.equal(textA.toString(), textB.toString());
  assert.ok(textA.toString().includes('Hello '));
  assert.ok(textA.toString().includes('World!'));
});

test('writeBlocksToYDoc and readBlocksFromYDoc round-trip structured blocks', () => {
  const doc = createYjsDoc();
  writeBlocksToYDoc(doc, [
    { id: '1', type: 'heading1', content: 'Demo Note' },
    { id: '2', type: 'todo', content: 'Test CRDT', checked: true },
  ]);

  const blocks = readBlocksFromYDoc(doc);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].content, 'Demo Note');
  assert.equal(blocks[1].checked, true);
});

test('E2EE AES-256-GCM encrypts, decrypts, and rejects wrong passphrase', async () => {
  const secretNote = JSON.stringify({ title: 'Mật khẩu ngân hàng', content: 'PIN: 998877' });
  const recoveryKey = generateRecoveryKey();
  assert.match(recoveryKey, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

  const encrypted = await encryptVaultPayload(secretNote, 'MasterPass@2026');
  assert.equal(encrypted.includes('998877'), false);

  const decrypted = await decryptVaultPayload(encrypted, 'MasterPass@2026');
  assert.equal(decrypted, secretNote);

  await assert.rejects(() => decryptVaultPayload(encrypted, 'WrongPassword'));
});

test('migrateLocalSnapshot upgrades v1 offline store to v2 without losing pending mutations', () => {
  const v1 = {
    schemaVersion: 1,
    notes: [{ id: 'n1', title: 'Offline Draft' }],
    folders: [{ id: 'f1', name: 'Work' }],
    pendingMutations: [
      {
        clientMutationId: 'mut-1',
        entityType: 'note',
        operation: 'upsert',
        entityId: 'n1',
        workspaceId: 'ws-1',
        clientTimestamp: '2026-11-23T10:00:00Z',
        payload: { title: 'Offline Draft' },
      },
    ],
  };

  const migrated = migrateLocalSnapshot(v1);
  assert.equal(migrated.schemaVersion, CURRENT_LOCAL_SCHEMA_VERSION);
  assert.equal(migrated.pendingMutations.length, 1);
  assert.equal(migrated.notes[0].isEncrypted, false);

  const queued = enqueueMutation(migrated.pendingMutations, {
    ...migrated.pendingMutations[0],
    clientMutationId: 'mut-2',
    payload: { title: 'Offline Draft v2' },
  });
  assert.equal(queued.length, 1);
  assert.equal(queued[0].clientMutationId, 'mut-2');
});
