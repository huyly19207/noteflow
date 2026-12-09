import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import {
  createYjsDoc,
  writeBlocksToYDoc,
  readBlocksFromYDoc,
  compactYjsDoc,
  encryptVaultPayload,
  decryptVaultPayload,
  recoverVaultPayload,
  resetVaultPassphraseWithRecoveryKey,
  generateRecoveryKey,
  migrateLocalSnapshot,
  enqueueMutation,
  CURRENT_LOCAL_SCHEMA_VERSION,
  MSG_SYNC_STEP_1,
  MSG_YJS_UPDATE,
  MSG_AWARENESS,
  encodeSyncFrame,
  decodeSyncFrame,
  encodeAwarenessFrame,
  decodeAwarenessPayload,
  colorForUserId,
  createOfflineStore,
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

test('Block-level Yjs CRDT merges concurrent edits on different blocks without duplication', () => {
  const baseDoc = createYjsDoc();
  writeBlocksToYDoc(baseDoc, [
    { id: 'blk-1', type: 'paragraph', content: 'Block One Original' },
    { id: 'blk-2', type: 'paragraph', content: 'Block Two Original' },
  ]);
  const initialState = Y.encodeStateAsUpdate(baseDoc);

  // Two offline clients start from the same initial note
  const docA = createYjsDoc();
  const docB = createYjsDoc();
  Y.applyUpdate(docA, initialState);
  Y.applyUpdate(docB, initialState);

  // Client A edits Block 1 while Client B simultaneously edits Block 2
  writeBlocksToYDoc(docA, [
    { id: 'blk-1', type: 'paragraph', content: 'Block One Edited By Alice' },
    { id: 'blk-2', type: 'paragraph', content: 'Block Two Original' },
  ]);
  writeBlocksToYDoc(docB, [
    { id: 'blk-1', type: 'paragraph', content: 'Block One Original' },
    { id: 'blk-2', type: 'paragraph', content: 'Block Two Edited By Bob' },
  ]);

  const upA = Y.encodeStateAsUpdate(docA);
  const upB = Y.encodeStateAsUpdate(docB);

  Y.applyUpdate(docA, upB);
  Y.applyUpdate(docB, upA);

  const blocksA = readBlocksFromYDoc(docA);
  const blocksB = readBlocksFromYDoc(docB);
  assert.equal(blocksA.length, 2, 'Must NEVER duplicate blocks on concurrent edits');
  assert.deepEqual(blocksA, blocksB);
  assert.equal(blocksA[0].content, 'Block One Edited By Alice');
  assert.equal(blocksA[1].content, 'Block Two Edited By Bob');
});

test('E2EE v2 Key Wrapping recovers vault and resets Master Password using Recovery Key', async () => {
  const secretNote = JSON.stringify({ title: 'Mật khẩu ngân hàng', content: 'PIN: 998877' });
  const recoveryKey = generateRecoveryKey();
  assert.match(recoveryKey, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

  const encrypted = await encryptVaultPayload(secretNote, 'MasterPass@2026', { recoveryKey });
  assert.equal(encrypted.includes('998877'), false);

  // Normal unlock with Master Password
  assert.equal(await decryptVaultPayload(encrypted, 'MasterPass@2026'), secretNote);
  await assert.rejects(() => decryptVaultPayload(encrypted, 'WrongPassword'));

  // Forget Master Password -> Recover using Recovery Key & reset to new Master Password
  assert.equal(await recoverVaultPayload(encrypted, recoveryKey), secretNote);
  await assert.rejects(() => recoverVaultPayload(encrypted, '0000-0000-0000-0000-0000-0000-0000-0000'));

  const { plaintext, updatedEnvelope } = await resetVaultPassphraseWithRecoveryKey(
    encrypted,
    recoveryKey,
    'NewMasterPass@2027'
  );
  assert.equal(plaintext, secretNote);
  assert.equal(await decryptVaultPayload(updatedEnvelope, 'NewMasterPass@2027'), secretNote);
  await assert.rejects(() => decryptVaultPayload(updatedEnvelope, 'MasterPass@2026'));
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

test('Yjs binary protocol frames & awareness encode/decode cleanly', () => {
  const payload = new Uint8Array([1, 2, 3, 4, 5]);
  const frame = encodeSyncFrame(MSG_YJS_UPDATE, payload);
  assert.equal(frame[0], MSG_YJS_UPDATE);
  const decoded = decodeSyncFrame(frame);
  assert.ok(decoded);
  assert.equal(decoded.type, MSG_YJS_UPDATE);
  assert.deepEqual(Array.from(decoded.payload), [1, 2, 3, 4, 5]);

  const step1 = encodeSyncFrame(MSG_SYNC_STEP_1, new Uint8Array([9]));
  assert.equal(decodeSyncFrame(step1)?.type, MSG_SYNC_STEP_1);

  const peers = [
    {
      userId: 'u-1',
      email: 'alice@noteflow.app',
      color: colorForUserId('u-1'),
      activeBlockId: 'blk_1',
      updatedAt: Date.now(),
    },
  ];
  const awFrame = encodeAwarenessFrame(peers);
  const awDecoded = decodeSyncFrame(awFrame);
  assert.equal(awDecoded?.type, MSG_AWARENESS);
  const parsedPeers = decodeAwarenessPayload(awDecoded.payload);
  assert.equal(parsedPeers.length, 1);
  assert.equal(parsedPeers[0].activeBlockId, 'blk_1');
});

test('compactYjsDoc shrinks accumulated tombstones while preserving rich blocks', () => {
  const doc = createYjsDoc();
  for (let i = 0; i < 40; i++) {
    writeBlocksToYDoc(doc, [
      { id: 'b1', type: 'paragraph', content: `Revision ${i}` },
      { id: 'b2', type: 'table', content: '', rows: [['H1', 'H2'], ['V1', `V${i}`]] },
      { id: 'b3', type: 'toggle', content: 'Summary', details: `Detail ${i}`, collapsed: true },
      { id: 'b4', type: 'image', content: 'pic', url: 'https://example.com/a.png', caption: 'Diagram' },
    ]);
  }

  const { compactedDoc, beforeBytes, afterBytes } = compactYjsDoc(doc);
  assert.ok(afterBytes < beforeBytes, `Expected compacted size ${afterBytes} < ${beforeBytes}`);
  const blocks = readBlocksFromYDoc(compactedDoc);
  assert.equal(blocks.length, 4);
  assert.deepEqual(blocks[1].rows, [['H1', 'H2'], ['V1', 'V39']]);
  assert.equal(blocks[2].details, 'Detail 39');
  assert.equal(blocks[3].url, 'https://example.com/a.png');
});

test('Offline storage adapter persists workspace snapshots and binary Yjs docs', async () => {
  const store = createOfflineStore();
  await store.saveWorkspaceSnapshot('ws-1', {
    schemaVersion: 1,
    lastSyncedAt: null,
    pendingMutations: [],
    notes: [{ id: 'n1', title: 'Offline Note' }],
    folders: [],
  });
  const snap = await store.getWorkspaceSnapshot('ws-1');
  assert.equal(snap?.schemaVersion, CURRENT_LOCAL_SCHEMA_VERSION);
  assert.equal(snap?.notes[0].title, 'Offline Note');

  const yBytes = new Uint8Array([10, 20, 30]);
  await store.saveYjsState('n1', yBytes);
  const loaded = await store.getYjsState('n1');
  assert.deepEqual(Array.from(loaded), [10, 20, 30]);
  await store.deleteYjsState('n1');
  assert.equal(await store.getYjsState('n1'), null);

  await store.clearAll();
  assert.equal(await store.getWorkspaceSnapshot('ws-1'), null);
});
