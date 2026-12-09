import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { PrismaClient } from '@prisma/client';
import {
  createYjsDoc,
  decodeAwarenessPayload,
  decodeSyncFrame,
  encodeSyncFrame,
  MSG_AWARENESS,
  MSG_E2EE_RELAY,
  MSG_SYNC_STEP_2,
  MSG_YJS_UPDATE,
  readBlocksFromYDoc,
  writeBlocksToYDoc,
} from '@note/sync-engine';
import { createNoteFlowServer } from '../dist/app.js';
import { DistributedSecurityStore } from '../dist/services/redis-store.js';
import { generateTotpCode } from '../dist/totp.js';
import { JsonStorageRepository } from '../dist/repository/json-repository.js';
import { PrismaStorageRepository } from '../dist/repository/prisma-repository.js';

async function startTestServer(repo) {
  await repo.init();
  const { server, closeRealtime } = createNoteFlowServer(repo, {
    disableRateLimit: true,
    ws: { persistDebounceMs: 120 },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
  const wsUrl = `ws://127.0.0.1:${address.port}/ws/sync`;

  return {
    baseUrl,
    wsUrl,
    async close() {
      await closeRealtime();
      await new Promise((resolve) => server.close(resolve));
      await repo.close();
    },
  };
}

async function apiJson(baseUrl, path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, headers: res.headers };
}

function registerSuite(driverLabel, createRepo) {
  test.describe(`NoteFlow API & Security Suite [${driverLabel}]`, () => {
    let srv;
    let userA;
    let userB;
    let wsA;
    const runTag = crypto.randomBytes(4).toString('hex');

    test.before(async () => {
      const repo = createRepo();
      srv = await startTestServer(repo);

      const regA = await apiJson(srv.baseUrl, '/auth/register', {
        method: 'POST',
        body: {
          email: `alice.${runTag}@test.local`,
          password: 'Password123',
          fullName: 'Alice Tester',
        },
      });
      assert.equal(regA.status, 201);
      userA = regA.data;

      const regB = await apiJson(srv.baseUrl, '/auth/register', {
        method: 'POST',
        body: {
          email: `bob.${runTag}@test.local`,
          password: 'Password123',
          fullName: 'Bob Tester',
        },
      });
      assert.equal(regB.status, 201);
      userB = regB.data;

      const wsRes = await apiJson(srv.baseUrl, '/workspaces', { token: userA.accessToken });
      assert.equal(wsRes.status, 200);
      wsA = wsRes.data.workspaces[0].id;
    });

    test.after(async () => {
      if (srv) await srv.close();
      if (driverLabel === 'prisma' && userA?.user?.id && userB?.user?.id) {
        const prisma = new PrismaClient();
        try {
          const userIds = [userA.user.id, userB.user.id];
          const ownedWs = await prisma.workspace.findMany({
            where: { ownerId: { in: userIds } },
            select: { id: true },
          });
          const wsIds = ownedWs.map((w) => w.id);
          await prisma.auditLog.deleteMany({
            where: { OR: [{ actorId: { in: userIds } }, { workspaceId: { in: wsIds } }] },
          });
          await prisma.processedMutation.deleteMany({ where: { workspaceId: { in: wsIds } } });
          await prisma.usageQuota.deleteMany({ where: { workspaceId: { in: wsIds } } });
          await prisma.workspace.deleteMany({ where: { id: { in: wsIds } } });
          await prisma.user.deleteMany({ where: { id: { in: userIds } } });
        } finally {
          await prisma.$disconnect();
        }
      }
    });

    test('Health endpoint reports active storage driver', async () => {
      const res = await apiJson(srv.baseUrl, '/health');
      assert.equal(res.status, 200);
      assert.equal(res.data.status, 'ok');
      assert.equal(res.data.driver, driverLabel);
    });

    test('Refresh Token Rotation & Reuse Detection revokes entire family', async () => {
      const login = await apiJson(srv.baseUrl, '/auth/login', {
        method: 'POST',
        body: { email: userA.user.email, password: 'Password123' },
      });
      assert.equal(login.status, 200);
      const rt1 = login.data.refreshToken;

      // Rotate rt1 -> rt2
      const rot1 = await apiJson(srv.baseUrl, '/auth/refresh', {
        method: 'POST',
        body: { refreshToken: rt1 },
      });
      assert.equal(rot1.status, 200);
      const rt2 = rot1.data.refreshToken;
      assert.notEqual(rt1, rt2);

      // Replay already-used rt1 -> Reuse Detection must reject & revoke family
      const replay = await apiJson(srv.baseUrl, '/auth/refresh', {
        method: 'POST',
        body: { refreshToken: rt1 },
      });
      assert.equal(replay.status, 401);

      // Even the previously valid rt2 in the same family must now be revoked!
      const afterRevoke = await apiJson(srv.baseUrl, '/auth/refresh', {
        method: 'POST',
        body: { refreshToken: rt2 },
      });
      assert.equal(afterRevoke.status, 401);

      // Verify audit log recorded AUTH_TOKEN_REUSE_ALERT
      const sec = await apiJson(srv.baseUrl, `/workspaces/${wsA}/security`, {
        token: userA.accessToken,
      });
      assert.equal(sec.status, 200);
      assert.ok(sec.data.auditLogs.some((l) => l.action === 'AUTH_TOKEN_REUSE_ALERT'));
    });

    test('IDOR & Cross-Tenant Isolation blocks unauthorized workspace/note access', async () => {
      const folderRes = await apiJson(srv.baseUrl, '/folders', {
        method: 'POST',
        token: userA.accessToken,
        body: { workspaceId: wsA, name: 'Secret Folder', color: '#6366F1' },
      });
      assert.equal(folderRes.status, 201);
      const folderId = folderRes.data.folder.id;

      const noteRes = await apiJson(srv.baseUrl, '/notes', {
        method: 'POST',
        token: userA.accessToken,
        body: {
          workspaceId: wsA,
          folderId,
          title: 'Secret Strategy',
          blocks: [{ id: 's1', type: 'paragraph', content: 'Top secret roadmap details' }],
        },
      });
      assert.equal(noteRes.status, 201);
      const noteId = noteRes.data.note.id;

      // Bob tries every read/write vector on Alice's workspace & note
      const checks = await Promise.all([
        apiJson(srv.baseUrl, `/workspaces/${wsA}/data`, { token: userB.accessToken }),
        apiJson(srv.baseUrl, `/workspaces/${wsA}/graph`, { token: userB.accessToken }),
        apiJson(srv.baseUrl, `/workspaces/${wsA}/security`, { token: userB.accessToken }),
        apiJson(srv.baseUrl, `/notes/${noteId}`, { token: userB.accessToken }),
        apiJson(srv.baseUrl, `/notes/${noteId}/backlinks`, { token: userB.accessToken }),
        apiJson(srv.baseUrl, `/notes/${noteId}/versions`, { token: userB.accessToken }),
        apiJson(srv.baseUrl, `/notes/${noteId}`, {
          method: 'PATCH',
          token: userB.accessToken,
          body: { title: 'Hacked' },
        }),
        apiJson(srv.baseUrl, `/notes/${noteId}/content`, {
          method: 'PUT',
          token: userB.accessToken,
          body: { blocks: [{ id: 'x', type: 'paragraph', content: 'pwned' }] },
        }),
        apiJson(srv.baseUrl, `/notes/${noteId}`, { method: 'DELETE', token: userB.accessToken }),
        apiJson(srv.baseUrl, `/folders/${folderId}`, { method: 'DELETE', token: userB.accessToken }),
      ]);

      for (const res of checks) {
        assert.equal(res.status, 403);
      }
    });

    test('Public Share & Direct Share enforce isolation, E2EE guard, and expiry', async () => {
      const targetNote = (
        await apiJson(srv.baseUrl, '/notes', {
          method: 'POST',
          token: userA.accessToken,
          body: {
            workspaceId: wsA,
            title: 'Public Guide',
            blocks: [{ id: 'p1', type: 'paragraph', content: 'Hello public world' }],
          },
        })
      ).data.note;

      // Private note links to Public Guide
      await apiJson(srv.baseUrl, '/notes', {
        method: 'POST',
        token: userA.accessToken,
        body: {
          workspaceId: wsA,
          title: 'Private Confidential Memo',
          blocks: [{ id: 'pr1', type: 'paragraph', content: 'Internal secret referencing [[Public Guide]]' }],
        },
      });

      // Enable public share
      const shareRes = await apiJson(srv.baseUrl, `/notes/${targetNote.id}/share`, {
        method: 'POST',
        token: userA.accessToken,
        body: { enabled: true },
      });
      assert.equal(shareRes.status, 200);
      const token = shareRes.data.publicToken;
      assert.ok(token);

      // Public payload must NOT leak backlinks, workspaceId, or private note titles
      const pubRes = await apiJson(srv.baseUrl, `/public/notes/${token}`);
      assert.equal(pubRes.status, 200);
      assert.equal(pubRes.data.title, 'Public Guide');
      assert.equal('backlinks' in pubRes.data, false);
      assert.equal('workspaceId' in pubRes.data, false);
      assert.equal(JSON.stringify(pubRes.data).includes('Private Confidential Memo'), false);

      // Expired public link returns 404
      await apiJson(srv.baseUrl, `/notes/${targetNote.id}/share`, {
        method: 'POST',
        token: userA.accessToken,
        body: { enabled: true, expiresAt: new Date(Date.now() - 60_000).toISOString() },
      });
      const expiredRes = await apiJson(srv.baseUrl, `/public/notes/${token}`);
      assert.equal(expiredRes.status, 404);

      // E2EE note cannot be shared publicly
      const e2eeNote = (
        await apiJson(srv.baseUrl, '/notes', {
          method: 'POST',
          token: userA.accessToken,
          body: {
            workspaceId: wsA,
            title: 'Vault Secret',
            isEncrypted: true,
            encryptedPayload: 'ciphertext-blob',
          },
        })
      ).data.note;
      const e2eeShare = await apiJson(srv.baseUrl, `/notes/${e2eeNote.id}/share`, {
        method: 'POST',
        token: userA.accessToken,
        body: { enabled: true },
      });
      assert.equal(e2eeShare.status, 400);

      // Direct share to Bob with VIEW: Bob can read note, CANNOT edit, CANNOT view backlinks
      const directShare = await apiJson(srv.baseUrl, `/notes/${targetNote.id}/share`, {
        method: 'POST',
        token: userA.accessToken,
        body: { sharedWithEmail: userB.user.email, permission: 'VIEW' },
      });
      assert.equal(directShare.status, 201);

      const bobRead = await apiJson(srv.baseUrl, `/notes/${targetNote.id}`, {
        token: userB.accessToken,
      });
      assert.equal(bobRead.status, 200);
      assert.equal(bobRead.data.access, 'view');

      const bobEditBlocked = await apiJson(srv.baseUrl, `/notes/${targetNote.id}/content`, {
        method: 'PUT',
        token: userB.accessToken,
        body: { blocks: [{ id: 'p1', type: 'paragraph', content: 'Should fail' }] },
      });
      assert.equal(bobEditBlocked.status, 403);

      const bobBacklinksBlocked = await apiJson(srv.baseUrl, `/notes/${targetNote.id}/backlinks`, {
        token: userB.accessToken,
      });
      assert.equal(bobBacklinksBlocked.status, 403);

      // Upgrade direct share to EDIT -> Bob can now edit
      await apiJson(srv.baseUrl, `/notes/${targetNote.id}/share`, {
        method: 'POST',
        token: userA.accessToken,
        body: { sharedWithEmail: userB.user.email, permission: 'EDIT' },
      });
      const bobEditOk = await apiJson(srv.baseUrl, `/notes/${targetNote.id}/content`, {
        method: 'PUT',
        token: userB.accessToken,
        body: { blocks: [{ id: 'p1', type: 'paragraph', content: 'Edited by Bob' }] },
      });
      assert.equal(bobEditOk.status, 200);
    });

    test('Team Workspace RBAC enforces OWNER/ADMIN/MEMBER permissions', async () => {
      const wsCreate = await apiJson(srv.baseUrl, '/workspaces', {
        method: 'POST',
        token: userA.accessToken,
        body: { name: `Team RBAC ${runTag}`, type: 'TEAM' },
      });
      assert.equal(wsCreate.status, 201);
      const teamWsId = wsCreate.data.workspace.id;

      // Owner invites Bob as MEMBER
      const invite = await apiJson(srv.baseUrl, `/workspaces/${teamWsId}/members`, {
        method: 'POST',
        token: userA.accessToken,
        body: { email: userB.user.email, role: 'MEMBER' },
      });
      assert.equal(invite.status, 201);
      assert.equal(invite.data.member.role, 'MEMBER');

      // MEMBER can create note, CANNOT change roles or invite
      const memberNote = await apiJson(srv.baseUrl, '/notes', {
        method: 'POST',
        token: userB.accessToken,
        body: { workspaceId: teamWsId, title: 'Team Note by Bob' },
      });
      assert.equal(memberNote.status, 201);

      const memberRoleDenied = await apiJson(
        srv.baseUrl,
        `/workspaces/${teamWsId}/members/${userA.user.id}`,
        {
          method: 'PATCH',
          token: userB.accessToken,
          body: { role: 'MEMBER' },
        }
      );
      assert.equal(memberRoleDenied.status, 403);

      // OWNER cannot demote self if last OWNER
      const lastOwnerDemote = await apiJson(
        srv.baseUrl,
        `/workspaces/${teamWsId}/members/${userA.user.id}`,
        {
          method: 'PATCH',
          token: userA.accessToken,
          body: { role: 'ADMIN' },
        }
      );
      assert.equal(lastOwnerDemote.status, 400);

      // OWNER promotes Bob to ADMIN and then removes Bob
      const promote = await apiJson(
        srv.baseUrl,
        `/workspaces/${teamWsId}/members/${userB.user.id}`,
        {
          method: 'PATCH',
          token: userA.accessToken,
          body: { role: 'ADMIN' },
        }
      );
      assert.equal(promote.status, 200);
      assert.equal(promote.data.member.role, 'ADMIN');

      const remove = await apiJson(
        srv.baseUrl,
        `/workspaces/${teamWsId}/members/${userB.user.id}`,
        {
          method: 'DELETE',
          token: userA.accessToken,
        }
      );
      assert.equal(remove.status, 200);

      // Bob loses access immediately
      const bobAfterRemove = await apiJson(srv.baseUrl, `/workspaces/${teamWsId}/data`, {
        token: userB.accessToken,
      });
      assert.equal(bobAfterRemove.status, 403);
    });

    test('Offline Metadata Delta Sync handles deleted folders, idempotency, and Edit-wins-over-Delete', async () => {
      const folder = (
        await apiJson(srv.baseUrl, '/folders', {
          method: 'POST',
          token: userA.accessToken,
          body: { workspaceId: wsA, name: 'Doomed Folder' },
        })
      ).data.folder;

      // Soft-delete folder on server before offline client syncs
      await apiJson(srv.baseUrl, `/folders/${folder.id}`, {
        method: 'DELETE',
        token: userA.accessToken,
      });

      const offlineNoteId = crypto.randomUUID();
      const mutId = `mut-${runTag}-1`;
      const sync1 = await apiJson(srv.baseUrl, '/sync/metadata', {
        method: 'POST',
        token: userA.accessToken,
        body: {
          workspaceId: wsA,
          lastSyncedAt: null,
          mutations: [
            {
              clientMutationId: mutId,
              entityType: 'note',
              operation: 'upsert',
              entityId: offlineNoteId,
              workspaceId: wsA,
              clientTimestamp: new Date().toISOString(),
              payload: {
                title: 'Offline Note Into Deleted Folder',
                folderId: folder.id,
                blocks: [{ id: 'o1', type: 'paragraph', content: 'Offline text' }],
              },
            },
          ],
        },
      });
      assert.equal(sync1.status, 200);
      const created = sync1.data.notes.find((n) => n.id === offlineNoteId);
      assert.ok(created);
      // Must safely fall back to Root (null) instead of FK error
      assert.equal(created.folderId, null);

      // Replay exact same mutation -> idempotent
      const syncReplay = await apiJson(srv.baseUrl, '/sync/metadata', {
        method: 'POST',
        token: userA.accessToken,
        body: {
          workspaceId: wsA,
          mutations: [
            {
              clientMutationId: mutId,
              entityType: 'note',
              operation: 'upsert',
              entityId: offlineNoteId,
              workspaceId: wsA,
              clientTimestamp: new Date().toISOString(),
              payload: { title: 'Should Not Overwrite On Replay' },
            },
          ],
        },
      });
      assert.equal(syncReplay.status, 200);
      assert.equal(
        syncReplay.data.notes.find((n) => n.id === offlineNoteId).title,
        'Offline Note Into Deleted Folder'
      );

      // Soft-delete the note, then push an offline edit -> Edit-wins-over-Delete restores it
      await apiJson(srv.baseUrl, `/notes/${offlineNoteId}`, {
        method: 'DELETE',
        token: userA.accessToken,
      });
      const syncEditWin = await apiJson(srv.baseUrl, '/sync/metadata', {
        method: 'POST',
        token: userA.accessToken,
        body: {
          workspaceId: wsA,
          mutations: [
            {
              clientMutationId: `mut-${runTag}-2`,
              entityType: 'note',
              operation: 'upsert',
              entityId: offlineNoteId,
              workspaceId: wsA,
              clientTimestamp: new Date().toISOString(),
              payload: { title: 'Restored By Offline Edit' },
            },
          ],
        },
      });
      assert.equal(syncEditWin.status, 200);
      const restored = syncEditWin.data.notes.find((n) => n.id === offlineNoteId);
      assert.equal(restored.deletedAt, null);
      assert.equal(restored.title, 'Restored By Offline Edit');
    });

    test('Version History records snapshots and restores previous state', async () => {
      const note = (
        await apiJson(srv.baseUrl, '/notes', {
          method: 'POST',
          token: userA.accessToken,
          body: {
            workspaceId: wsA,
            title: 'Versioned Doc v1',
            blocks: [{ id: 'v1', type: 'paragraph', content: 'Initial v1 content' }],
          },
        })
      ).data.note;

      await apiJson(srv.baseUrl, `/notes/${note.id}/content`, {
        method: 'PUT',
        token: userA.accessToken,
        body: {
          title: 'Versioned Doc v2',
          blocks: [{ id: 'v2', type: 'paragraph', content: 'Updated v2 content' }],
        },
      });

      const versionsRes = await apiJson(srv.baseUrl, `/notes/${note.id}/versions`, {
        token: userA.accessToken,
      });
      assert.equal(versionsRes.status, 200);
      assert.ok(versionsRes.data.versions.length >= 1);
      const v1Snap = versionsRes.data.versions[0];
      assert.equal(v1Snap.title, 'Versioned Doc v1');

      const restoreRes = await apiJson(
        srv.baseUrl,
        `/notes/${note.id}/versions/${v1Snap.id}/restore`,
        {
          method: 'POST',
          token: userA.accessToken,
        }
      );
      assert.equal(restoreRes.status, 200);
      assert.equal(restoreRes.data.note.title, 'Versioned Doc v1');
      assert.equal(restoreRes.data.note.blocks[0].content, 'Initial v1 content');
    });

    test('Attachments enforce MIME security, signed upload, quota tracking, and orphan cleanup', async () => {
      const note = (
        await apiJson(srv.baseUrl, '/notes', {
          method: 'POST',
          token: userA.accessToken,
          body: { workspaceId: wsA, title: 'Attachment Note' },
        })
      ).data.note;

      // Dangerous SVG/HTML MIME must be rejected
      const svgBlocked = await apiJson(srv.baseUrl, '/attachments/presigned-url', {
        method: 'POST',
        token: userA.accessToken,
        body: {
          noteId: note.id,
          fileName: 'xss.svg',
          mimeType: 'image/svg+xml',
          fileSize: 256,
        },
      });
      assert.equal(svgBlocked.status, 400);

      // Valid PNG upload flow (real PNG Magic Bytes)
      const payloadBytes = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.from('PNG_VALID_BINARY_PAYLOAD_1234567890'),
      ]);
      const presign = await apiJson(srv.baseUrl, '/attachments/presigned-url', {
        method: 'POST',
        token: userA.accessToken,
        body: {
          noteId: note.id,
          fileName: '../../diagram.png',
          mimeType: 'image/png',
          fileSize: payloadBytes.length,
        },
      });
      assert.equal(presign.status, 201);
      assert.equal(presign.data.attachment.fileName.includes('..'), true); // sanitized without slashes
      assert.equal(presign.data.attachment.fileName.includes('/'), false);

      // Spoofed HTML bytes disguised as image/png MUST be blocked by Magic Bytes inspection!
      const spoofedBytes = Buffer.from('<html><script>alert(1)</script></html>');
      const spoofUpload = await fetch(presign.data.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/png' },
        body: spoofedBytes,
      });
      assert.equal(spoofUpload.status, 400);

      // Tampered upload signature rejected
      const badUpload = await fetch(`${presign.data.uploadUrl}00`, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/png' },
        body: payloadBytes,
      });
      assert.equal(badUpload.status, 403);

      // Valid signed upload (also works even if Content-Type is omitted)
      const goodUpload = await fetch(presign.data.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/png' },
        body: payloadBytes,
      });
      assert.equal(goodUpload.status, 200);

      // Confirm attachment -> marks ACTIVE & updates storage quota
      const confirm = await apiJson(
        srv.baseUrl,
        `/attachments/${presign.data.attachmentId}/confirm`,
        {
          method: 'POST',
          token: userA.accessToken,
        }
      );
      assert.equal(confirm.status, 200);
      assert.equal(confirm.data.attachment.status, 'ACTIVE');
      assert.ok(confirm.data.downloadUrl?.includes('sig='));

      // Persistent signed downloadUrl works directly for <img> rendering across F5 reloads
      const signedImgRes = await fetch(confirm.data.downloadUrl);
      assert.equal(signedImgRes.status, 200);
      assert.deepEqual(Buffer.from(await signedImgRes.arrayBuffer()), payloadBytes);

      // Tampered signed downloadUrl rejected
      const tamperedImgRes = await fetch(`${confirm.data.downloadUrl}ff`);
      assert.equal(tamperedImgRes.status, 401);

      const secAfterUpload = await apiJson(srv.baseUrl, `/workspaces/${wsA}/security`, {
        token: userA.accessToken,
      });
      assert.ok(secAfterUpload.data.quota.storageBytesUsed >= payloadBytes.length);

      // Bob cannot download Alice's attachment
      const bobDl = await fetch(`${srv.baseUrl}/attachments/${presign.data.attachmentId}/download`, {
        headers: { Authorization: `Bearer ${userB.accessToken}` },
      });
      assert.equal(bobDl.status, 403);

      // Alice downloads attachment with nosniff header
      const aliceDl = await fetch(`${srv.baseUrl}/attachments/${presign.data.attachmentId}/download`, {
        headers: { Authorization: `Bearer ${userA.accessToken}` },
      });
      assert.equal(aliceDl.status, 200);
      assert.equal(aliceDl.headers.get('x-content-type-options'), 'nosniff');
      const dlBuf = Buffer.from(await aliceDl.arrayBuffer());
      assert.deepEqual(dlBuf, payloadBytes);

      // Delete active attachment decrements quota
      const delAtt = await apiJson(srv.baseUrl, `/attachments/${presign.data.attachmentId}`, {
        method: 'DELETE',
        token: userA.accessToken,
      });
      assert.equal(delAtt.status, 200);

      // Create an unconfirmed PENDING attachment and run orphan cleanup
      const stale = await apiJson(srv.baseUrl, '/attachments/presigned-url', {
        method: 'POST',
        token: userA.accessToken,
        body: {
          noteId: note.id,
          fileName: 'abandoned.pdf',
          mimeType: 'application/pdf',
          fileSize: 1024,
        },
      });
      assert.equal(stale.status, 201);

      const cleanup = await apiJson(srv.baseUrl, `/workspaces/${wsA}/attachments/cleanup`, {
        method: 'POST',
        token: userA.accessToken,
        body: { olderThanMinutes: 0 },
      });
      assert.equal(cleanup.status, 200);
      assert.ok(cleanup.data.deletedCount >= 1);
    });

    test('WebSocket Yjs CRDT syncs binary updates, awareness cursors, persists to DB, and dumb-relays E2EE', async () => {
      const note = (
        await apiJson(srv.baseUrl, '/notes', {
          method: 'POST',
          token: userA.accessToken,
          body: {
            workspaceId: wsA,
            title: 'Realtime CRDT Doc',
            blocks: [{ id: 'init1', type: 'paragraph', content: 'Start' }],
          },
        })
      ).data.note;

      // Unauthorized Bob is rejected with close code 4003 before sharing
      const rejectedCode = await new Promise((resolve) => {
        const badWs = new WebSocket(
          `${srv.wsUrl}?token=${encodeURIComponent(userB.accessToken)}&noteId=${encodeURIComponent(note.id)}`
        );
        badWs.on('close', (code) => resolve(code));
      });
      assert.equal(rejectedCode, 4003);

      // Share note with Bob (EDIT)
      await apiJson(srv.baseUrl, `/notes/${note.id}/share`, {
        method: 'POST',
        token: userA.accessToken,
        body: { sharedWithEmail: userB.user.email, permission: 'EDIT' },
      });

      const docA = createYjsDoc();
      const docB = createYjsDoc();

      const openSocket = (token, noteId) =>
        new Promise((resolve, reject) => {
          const ws = new WebSocket(
            `${srv.wsUrl}?token=${encodeURIComponent(token)}&noteId=${encodeURIComponent(noteId)}`
          );
          const onMsg = (raw, isBinary) => {
            if (!isBinary) {
              try {
                const parsed = JSON.parse(raw.toString());
                if (parsed.type === 'presence') {
                  ws.off('message', onMsg);
                  resolve(ws);
                }
              } catch {
                // ignore
              }
            }
          };
          ws.on('message', onMsg);
          ws.once('error', reject);
        });

      const wsAInst = await openSocket(userA.accessToken, note.id);
      const wsBInst = await openSocket(userB.accessToken, note.id);

      let resolveBUpdate;
      const bGotUpdate = new Promise((r) => {
        resolveBUpdate = r;
      });
      let resolveBAwareness;
      const bGotAwareness = new Promise((r) => {
        resolveBAwareness = r;
      });

      wsBInst.on('message', (raw, isBinary) => {
        if (!isBinary) return;
        const buf = Buffer.isBuffer(raw) ? new Uint8Array(raw) : new Uint8Array(raw);
        const frame = decodeSyncFrame(buf);
        if (!frame) return;
        if (frame.type === MSG_SYNC_STEP_2 || frame.type === MSG_YJS_UPDATE) {
          Y.applyUpdate(docB, frame.payload);
          const blocks = readBlocksFromYDoc(docB);
          if (blocks.some((b) => b.content === 'Synced over Yjs binary!')) {
            resolveBUpdate(blocks);
          }
        } else if (frame.type === MSG_AWARENESS) {
          const peers = decodeAwarenessPayload(frame.payload);
          if (peers.some((p) => p.activeBlockId === 'blk_live_1')) {
            resolveBAwareness(peers);
          }
        }
      });

      // Alice writes rich blocks to docA and sends binary MSG_YJS_UPDATE
      writeBlocksToYDoc(docA, [
        { id: 'blk_live_1', type: 'paragraph', content: 'Synced over Yjs binary!' },
        { id: 'blk_tbl', type: 'table', content: '', rows: [['K', 'V'], ['CRDT', 'Yjs']] },
      ]);
      wsAInst.send(encodeSyncFrame(MSG_YJS_UPDATE, Y.encodeStateAsUpdate(docA)), { binary: true });
      wsAInst.send(JSON.stringify({ type: 'awareness', activeBlockId: 'blk_live_1' }));

      const [mergedBlocks, peers] = await Promise.all([bGotUpdate, bGotAwareness]);
      assert.equal(mergedBlocks.length, 2);
      assert.deepEqual(mergedBlocks[1].rows, [['K', 'V'], ['CRDT', 'Yjs']]);
      assert.ok(peers.some((p) => p.userId === userA.user.id && p.activeBlockId === 'blk_live_1'));

      wsAInst.close();
      wsBInst.close();

      // Wait briefly for debounced persistence flush, then verify DB has the Yjs content
      await new Promise((r) => setTimeout(r, 250));
      const persisted = await apiJson(srv.baseUrl, `/notes/${note.id}`, {
        token: userA.accessToken,
      });
      assert.equal(persisted.status, 200);
      assert.ok(persisted.data.note.plainText.includes('Synced over Yjs binary!'));

      // Verify E2EE Dumb Relay forwards raw ciphertext bytes untouched
      const e2eeNote = (
        await apiJson(srv.baseUrl, '/notes', {
          method: 'POST',
          token: userA.accessToken,
          body: {
            workspaceId: wsA,
            title: 'E2EE Realtime Vault',
            isEncrypted: true,
            encryptedPayload: 'initial-cipher',
          },
        })
      ).data.note;

      const e2eeWs1 = await openSocket(userA.accessToken, e2eeNote.id);
      const e2eeWs2 = await openSocket(userA.accessToken, e2eeNote.id);
      const opaqueCipher = new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x42]);
      const receivedCipher = new Promise((resolve) => {
        e2eeWs2.on('message', (raw, isBinary) => {
          if (!isBinary) return;
          const frame = decodeSyncFrame(new Uint8Array(raw));
          if (frame?.type === MSG_E2EE_RELAY) resolve(Array.from(frame.payload));
        });
      });

      e2eeWs1.send(encodeSyncFrame(MSG_E2EE_RELAY, opaqueCipher), { binary: true });
      assert.deepEqual(await receivedCipher, Array.from(opaqueCipher));
      e2eeWs1.close();
      e2eeWs2.close();
    });

    test('Hybrid Search (Vietnamese diacritic-insensitive), pgvector AI RAG SSE, Transform & E2EE isolation', async () => {
      const vnNote = (
        await apiJson(srv.baseUrl, '/notes', {
          method: 'POST',
          token: userA.accessToken,
          body: {
            workspaceId: wsA,
            title: 'Kiến trúc Hệ thống Phân tán',
            tags: ['kien-truc'],
            blocks: [
              {
                id: 'vn1',
                type: 'paragraph',
                content:
                  'Cần triển khai đồng bộ ngoại tuyến bằng Yjs CRDT kết hợp tìm kiếm vector pgvector cho ghi chú tiếng Việt.',
              },
            ],
          },
        })
      ).data.note;

      const e2eeSecretNote = (
        await apiJson(srv.baseUrl, '/notes', {
          method: 'POST',
          token: userA.accessToken,
          body: {
            workspaceId: wsA,
            title: 'Kho Mật khẩu E2EE',
            isEncrypted: true,
            encryptedPayload: 'super_secret_vault_pgvector_token_999',
          },
        })
      ).data.note;

      // Diacritic-insensitive Hybrid Search ("kien truc he thong phan tan" without accents)
      const searchRes = await apiJson(
        srv.baseUrl,
        `/search?workspaceId=${encodeURIComponent(wsA)}&q=${encodeURIComponent('kien truc phan tan')}&mode=hybrid`,
        { token: userA.accessToken }
      );
      assert.equal(searchRes.status, 200);
      assert.ok(searchRes.data.results.some((n) => n.id === vnNote.id));

      // Semantic search mode via pgvector / cosine embeddings
      const semanticRes = await apiJson(
        srv.baseUrl,
        `/search?workspaceId=${encodeURIComponent(wsA)}&q=${encodeURIComponent('dong bo ngoai tuyen pgvector')}&mode=semantic`,
        { token: userA.accessToken }
      );
      assert.equal(semanticRes.status, 200);
      assert.ok(semanticRes.data.results.some((n) => n.id === vnNote.id));

      // AI RAG SSE Streaming endpoint
      const sseRes = await fetch(`${srv.baseUrl}/ai/ask`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${userA.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          workspaceId: wsA,
          question: 'Hệ thống đồng bộ ngoại tuyến và pgvector được triển khai như thế nào?',
        }),
      });
      assert.equal(sseRes.status, 200);
      assert.ok(sseRes.headers.get('content-type')?.includes('text/event-stream'));

      const sseBody = await sseRes.text();
      assert.ok(sseBody.includes('event: sources'));
      assert.ok(sseBody.includes('event: token'));
      assert.ok(sseBody.includes('event: done'));
      assert.ok(sseBody.includes('Kiến trúc Hệ thống Phân tán'));
      // E2EE note MUST NEVER leak into AI RAG sources or answer
      assert.equal(sseBody.includes('Kho Mật khẩu E2EE'), false);
      assert.equal(sseBody.includes('super_secret_vault_pgvector_token_999'), false);

      // AI Quota was incremented
      const secAfterAi = await apiJson(srv.baseUrl, `/workspaces/${wsA}/security`, {
        token: userA.accessToken,
      });
      assert.ok(secAfterAi.data.quota.aiTokensUsed > 0);

      // AI Transform works on standard note and blocks E2EE note
      const sumRes = await apiJson(srv.baseUrl, '/ai/transform', {
        method: 'POST',
        token: userA.accessToken,
        body: { workspaceId: wsA, noteId: vnNote.id, action: 'action_items' },
      });
      assert.equal(sumRes.status, 200);
      assert.ok(sumRes.data.result.includes('- [ ]'));

      const e2eeBlocked = await apiJson(srv.baseUrl, '/ai/transform', {
        method: 'POST',
        token: userA.accessToken,
        body: { workspaceId: wsA, noteId: e2eeSecretNote.id, action: 'summarize' },
      });
      assert.equal(e2eeBlocked.status, 400);

      // Note suggestions endpoint
      const sugRes = await apiJson(srv.baseUrl, `/notes/${vnNote.id}/suggestions`, {
        token: userA.accessToken,
      });
      assert.equal(sugRes.status, 200);
      assert.ok(Array.isArray(sugRes.data.suggestedTags));
      assert.ok(Array.isArray(sugRes.data.relatedNotes));
    });

    test('Import Obsidian Markdown links notes & Export HTML/PDF blocks XSS and SSRF', async () => {
      const importRes = await apiJson(srv.baseUrl, `/workspaces/${wsA}/import/markdown`, {
        method: 'POST',
        token: userA.accessToken,
        body: {
          files: [
            {
              fileName: 'Obsidian Hub.md',
              content:
                '---\ntags: [obsidian, import-test]\n---\n# Obsidian Hub\nKết nối tới [[Obsidian Leaf]] để xem chi tiết.',
            },
            {
              fileName: 'Obsidian Leaf.md',
              content: '# Obsidian Leaf\nNội dung con được liên kết từ Hub.',
            },
          ],
        },
      });
      assert.equal(importRes.status, 201);
      assert.equal(importRes.data.importedCount, 2);
      const leafNote = importRes.data.notes.find((n) => n.title === 'Obsidian Leaf');
      const hubNote = importRes.data.notes.find((n) => n.title === 'Obsidian Hub');
      assert.ok(hubNote.tags.includes('obsidian'));

      // Verify [[WikiLink]] backlink was automatically wired across imported files
      const blRes = await apiJson(srv.baseUrl, `/notes/${leafNote.id}/backlinks`, {
        token: userA.accessToken,
      });
      assert.equal(blRes.status, 200);
      assert.ok(blRes.data.linkedMentions.some((b) => b.sourceNoteId === hubNote.id));

      // Create note with XSS payload + SSRF internal/cloud metadata image URLs
      const hostileNote = (
        await apiJson(srv.baseUrl, '/notes', {
          method: 'POST',
          token: userA.accessToken,
          body: {
            workspaceId: wsA,
            title: 'Export Security Test <script>alert(1)</script>',
            blocks: [
              { id: 'x1', type: 'paragraph', content: '<img src=x onerror=alert(2)>' },
              {
                id: 'x2',
                type: 'image',
                content: 'aws-meta',
                url: 'http://169.254.169.254/latest/meta-data/iam.png',
              },
              {
                id: 'x3',
                type: 'image',
                content: 'local-redis',
                url: 'http://127.0.0.1:6379/dump.png',
              },
              {
                id: 'x4',
                type: 'image',
                content: 'safe-img',
                url: 'https://example.com/safe-diagram.png',
                caption: 'Safe Diagram',
              },
            ],
          },
        })
      ).data.note;

      const exportRes = await fetch(
        `${srv.baseUrl}/notes/${hostileNote.id}/export?format=pdf-html`,
        { headers: { Authorization: `Bearer ${userA.accessToken}` } }
      );
      assert.equal(exportRes.status, 200);
      assert.ok(exportRes.headers.get('content-security-policy')?.includes("script-src 'none'"));
      const html = await exportRes.text();
      assert.equal(html.includes('<script>alert(1)</script>'), false);
      assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
      // SSRF internal/metadata URLs MUST be stripped!
      assert.equal(html.includes('169.254.169.254'), false);
      assert.equal(html.includes('127.0.0.1:6379'), false);
      // Safe public HTTPS image is preserved
      assert.ok(html.includes('https://example.com/safe-diagram.png'));
    });

    test('Security Hardening & Perf: HttpOnly cookie refresh, 2FA TOTP, Email Brute-Force lockout, Compression & ETag 304', async () => {
      // 1. Login sets HttpOnly SameSite=Strict refresh cookie and refresh works via cookie only
      const loginRaw = await fetch(`${srv.baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: userA.user.email, password: 'Password123' }),
      });
      assert.equal(loginRaw.status, 200);
      const setCookie = loginRaw.headers.get('set-cookie') || '';
      assert.ok(setCookie.includes('noteflow_rt='));
      assert.ok(setCookie.includes('HttpOnly'));
      assert.ok(setCookie.includes('SameSite=Strict'));

      const cookiePair = setCookie.split(';')[0];
      const cookieRefresh = await fetch(`${srv.baseUrl}/auth/refresh`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookiePair,
          Origin: 'http://localhost:3000',
        },
        body: JSON.stringify({}),
      });
      assert.equal(cookieRefresh.status, 200);
      assert.ok(cookieRefresh.headers.get('x-request-id'));

      // Custom valid X-Request-Id is echoed back for distributed tracing
      const traceRes = await fetch(`${srv.baseUrl}/health`, {
        headers: { 'X-Request-Id': 'req-trace-12345678' },
      });
      assert.equal(traceRes.status, 200);
      assert.equal(traceRes.headers.get('x-request-id'), 'req-trace-12345678');

      // Timing-safe unknown email rejection
      const unknownLogin = await apiJson(srv.baseUrl, '/auth/login', {
        method: 'POST',
        body: { email: `nobody.${runTag}@test.local`, password: 'Password123' },
      });
      assert.equal(unknownLogin.status, 401);

      // 2. 2FA TOTP (RFC 6238) setup -> verify -> 30s replay defense -> backup recovery codes -> disable
      const setup2fa = await apiJson(srv.baseUrl, '/auth/2fa/setup', {
        method: 'POST',
        token: userA.accessToken,
      });
      assert.equal(setup2fa.status, 200);
      assert.ok(setup2fa.data.secret);
      assert.ok(setup2fa.data.otpauthUri.startsWith('otpauth://totp/'));

      const nowMs = Date.now();
      const step0Code = generateTotpCode(setup2fa.data.secret, nowMs);
      const verify2fa = await apiJson(srv.baseUrl, '/auth/2fa/verify', {
        method: 'POST',
        token: userA.accessToken,
        body: { code: step0Code },
      });
      assert.equal(verify2fa.status, 200);
      assert.equal(verify2fa.data.totpEnabled, true);
      assert.ok(Array.isArray(verify2fa.data.backupCodes));
      assert.equal(verify2fa.data.backupCodes.length, 10);

      // Login without 2FA code must fail with requires2fa: true
      const loginNo2fa = await apiJson(srv.baseUrl, '/auth/login', {
        method: 'POST',
        body: { email: userA.user.email, password: 'Password123' },
      });
      assert.equal(loginNo2fa.status, 401);
      assert.equal(loginNo2fa.data.requires2fa, true);

      // Replaying exact same TOTP code from step0 (already consumed by /2fa/verify) MUST fail!
      const replayTotp = await apiJson(srv.baseUrl, '/auth/login', {
        method: 'POST',
        body: {
          email: userA.user.email,
          password: 'Password123',
          totpCode: step0Code,
        },
      });
      assert.equal(replayTotp.status, 401);

      // Login with next time-step (+30s drift window, step > totpLastStep) succeeds once
      const step1Code = generateTotpCode(setup2fa.data.secret, nowMs + 30_000);
      const loginWith2fa = await apiJson(srv.baseUrl, '/auth/login', {
        method: 'POST',
        body: {
          email: userA.user.email,
          password: 'Password123',
          totpCode: step1Code,
        },
      });
      assert.equal(loginWith2fa.status, 200);

      // Replaying step1Code again MUST fail (anti-replay)
      const replayStep1 = await apiJson(srv.baseUrl, '/auth/login', {
        method: 'POST',
        body: {
          email: userA.user.email,
          password: 'Password123',
          totpCode: step1Code,
        },
      });
      assert.equal(replayStep1.status, 401);

      // Login using one-time Backup Recovery Code succeeds once, then rejects replay
      const backup0 = verify2fa.data.backupCodes[0];
      const backup1 = verify2fa.data.backupCodes[1];
      const loginWithBackup = await apiJson(srv.baseUrl, '/auth/login', {
        method: 'POST',
        body: {
          email: userA.user.email,
          password: 'Password123',
          backupCode: backup0,
        },
      });
      assert.equal(loginWithBackup.status, 200);
      assert.equal(loginWithBackup.data.user.backupCodesRemaining, 9);

      const replayBackup = await apiJson(srv.baseUrl, '/auth/login', {
        method: 'POST',
        body: {
          email: userA.user.email,
          password: 'Password123',
          backupCode: backup0,
        },
      });
      assert.equal(replayBackup.status, 401);

      // Disable 2FA cleanly using remaining backup code
      const disable2fa = await apiJson(srv.baseUrl, '/auth/2fa/disable', {
        method: 'POST',
        token: userA.accessToken,
        body: { code: backup1 },
      });
      assert.equal(disable2fa.status, 200);

      // 3. Per-email Brute-Force lockout after 5 wrong password attempts
      for (let i = 0; i < 5; i++) {
        const bad = await apiJson(srv.baseUrl, '/auth/login', {
          method: 'POST',
          body: { email: userB.user.email, password: 'WrongPassword99' },
        });
        assert.equal(bad.status, 401);
      }
      const locked = await apiJson(srv.baseUrl, '/auth/login', {
        method: 'POST',
        body: { email: userB.user.email, password: 'Password123' },
      });
      assert.equal(locked.status, 429);
      assert.ok(Number(locked.headers.get('retry-after')) >= 1);

      // 4. Public Note ETag + 304 Not Modified & HTTP Compression on large responses
      const bigNote = (
        await apiJson(srv.baseUrl, '/notes', {
          method: 'POST',
          token: userA.accessToken,
          body: {
            workspaceId: wsA,
            title: 'Large Compressed Note',
            blocks: [{ id: 'big1', type: 'paragraph', content: 'NoteFlow performance test! '.repeat(120) }],
          },
        })
      ).data.note;
      const pubShare = await apiJson(srv.baseUrl, `/notes/${bigNote.id}/share`, {
        method: 'POST',
        token: userA.accessToken,
        body: { enabled: true },
      });

      const firstGet = await fetch(`${srv.baseUrl}/public/notes/${pubShare.data.publicToken}`, {
        headers: { 'Accept-Encoding': 'gzip' },
      });
      assert.equal(firstGet.status, 200);
      const etag = firstGet.headers.get('etag');
      assert.ok(etag);
      assert.equal(firstGet.headers.get('content-encoding'), 'gzip');

      const secondGet = await fetch(`${srv.baseUrl}/public/notes/${pubShare.data.publicToken}`, {
        headers: { 'If-None-Match': etag },
      });
      assert.equal(secondGet.status, 304);

      // 5. Tightened CSRF Guard blocks hostile Origin, Origin: null, missing Origin+Referer, and foreign Referer
      for (const hostileHeaders of [
        { Origin: 'https://evil-attacker.example' },
        { Origin: 'null' },
        {},
        { Referer: 'https://evil-attacker.example/phish' },
      ]) {
        const csrfBlocked = await fetch(`${srv.baseUrl}/auth/refresh`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Cookie: cookiePair,
            ...hostileHeaders,
          },
          body: JSON.stringify({}),
        });
        assert.equal(csrfBlocked.status, 403);
      }

      // Valid Referer (without Origin) is allowed
      const validRefererRefresh = await fetch(`${srv.baseUrl}/auth/refresh`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookiePair,
          Referer: 'http://localhost:3000/settings',
        },
        body: JSON.stringify({}),
      });
      assert.notEqual(validRefererRefresh.status, 403);

      // 6. One-time WebSocket Ticket authenticates once and rejects replay (4001)
      const ticketRes = await apiJson(srv.baseUrl, '/ws/ticket', {
        method: 'POST',
        token: userA.accessToken,
        body: { noteId: bigNote.id },
      });
      assert.equal(ticketRes.status, 201);
      assert.ok(ticketRes.data.ticket.startsWith('wst_'));

      const firstUseOk = await new Promise((resolve, reject) => {
        const ws = new WebSocket(
          `${srv.wsUrl}?ticket=${encodeURIComponent(ticketRes.data.ticket)}&noteId=${encodeURIComponent(bigNote.id)}`
        );
        ws.on('message', (raw, isBinary) => {
          if (!isBinary && raw.toString().includes('"presence"')) {
            ws.close();
            resolve(true);
          }
        });
        ws.once('error', reject);
      });
      assert.equal(firstUseOk, true);

      const replayCode = await new Promise((resolve) => {
        const wsReplay = new WebSocket(
          `${srv.wsUrl}?ticket=${encodeURIComponent(ticketRes.data.ticket)}&noteId=${encodeURIComponent(bigNote.id)}`
        );
        wsReplay.once('close', (code) => resolve(code));
      });
      assert.equal(replayCode, 4001);

      // 7. Lightweight workspace summary mode omits full blocks array
      const summaryRes = await apiJson(srv.baseUrl, `/workspaces/${wsA}/data?summary=true`, {
        token: userA.accessToken,
      });
      assert.equal(summaryRes.status, 200);
      assert.equal(summaryRes.data.summaryOnly, true);
      const summaryBig = summaryRes.data.notes.find((n) => n.id === bigNote.id);
      assert.ok(summaryBig);
      assert.deepEqual(summaryBig.blocks, []);
      assert.ok(summaryBig.plainText.length <= 160);

      // 8. Short-lived signed attachment URL (30 min TTL) & authenticated refresh endpoint + IDOR check
      const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03]);
      const pre = await apiJson(srv.baseUrl, '/attachments/presigned-url', {
        method: 'POST',
        token: userA.accessToken,
        body: {
          noteId: bigNote.id,
          fileName: 'short-ttl.png',
          mimeType: 'image/png',
          fileSize: pngBytes.length,
        },
      });
      assert.equal(pre.status, 201);
      const up = await fetch(pre.data.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/png' },
        body: pngBytes,
      });
      assert.equal(up.status, 200);
      const conf = await apiJson(srv.baseUrl, `/attachments/${pre.data.attachmentId}/confirm`, {
        method: 'POST',
        token: userA.accessToken,
      });
      assert.equal(conf.status, 200);
      assert.ok(conf.data.expiresAt);
      const ttlMs = new Date(conf.data.expiresAt).getTime() - Date.now();
      assert.ok(ttlMs > 20 * 60_000 && ttlMs <= 31 * 60_000, `Expected ~30m TTL, got ${ttlMs}ms`);

      const refreshedUrl = await apiJson(
        srv.baseUrl,
        `/attachments/${pre.data.attachmentId}/signed-url`,
        { token: userA.accessToken }
      );
      assert.equal(refreshedUrl.status, 200);
      assert.ok(refreshedUrl.data.downloadUrl.includes('sig='));

      const idorSigned = await apiJson(
        srv.baseUrl,
        `/attachments/${pre.data.attachmentId}/signed-url`,
        { token: userB.accessToken }
      );
      assert.equal(idorSigned.status, 403);
    });
  });
}

test('Production Hardening: Heavy-Route Rate Limiter, WS Ticket-Only Mode, & Slowloris Timeouts', async () => {
  const repo = new JsonStorageRepository({ inMemory: true });
  await repo.init();
  const { server, closeRealtime } = createNoteFlowServer(repo, {
    disableRateLimit: false,
    disableRedis: true,
    ws: { requireTicket: true },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
  const wsUrl = `ws://127.0.0.1:${address.port}/ws/sync`;

  try {
    // 1. Slowloris HTTP timeouts are actively configured
    assert.equal(server.headersTimeout, 15_000);
    assert.equal(server.requestTimeout, 30_000);
    assert.equal(server.keepAliveTimeout, 5_000);

    // Register fresh user
    const reg = await apiJson(baseUrl, '/auth/register', {
      method: 'POST',
      body: {
        email: `ratelimit.${crypto.randomBytes(4).toString('hex')}@test.local`,
        password: 'Password123',
        fullName: 'Rate Tester',
      },
    });
    assert.equal(reg.status, 201);
    const token = reg.data.accessToken;
    const wsRes = await apiJson(baseUrl, '/workspaces', { token });
    const wsId = wsRes.data.workspaces[0].id;
    const note = (
      await apiJson(baseUrl, '/notes', {
        method: 'POST',
        token,
        body: { workspaceId: wsId, title: 'Ticket Only Note' },
      })
    ).data.note;

    // 2. Production WS mode rejects legacy ?token= query parameter with 4001
    const legacyCloseCode = await new Promise((resolve) => {
      const ws = new WebSocket(
        `${wsUrl}?token=${encodeURIComponent(token)}&noteId=${encodeURIComponent(note.id)}`
      );
      ws.once('close', (code) => resolve(code));
    });
    assert.equal(legacyCloseCode, 4001);

    // 3. Heavy-Route Rate Limiter (15 req/min on /search) returns 429 + Retry-After on 16th call
    let hit429 = false;
    for (let i = 0; i < 16; i++) {
      const r = await apiJson(baseUrl, `/search?workspaceId=${wsId}&q=test`, { token });
      if (r.status === 429) {
        hit429 = true;
        assert.ok(Number(r.headers.get('retry-after')) >= 1);
        assert.equal(r.headers.get('x-ratelimit-limit'), '15');
        break;
      }
      assert.equal(r.status, 200);
    }
    assert.equal(hit429, true, 'Heavy route /search must enforce 15 req/min rate limit');
  } finally {
    await closeRealtime();
    await new Promise((resolve) => server.close(resolve));
    await repo.close();
  }
});

// Always run against fast isolated in-memory JSON repository
registerSuite('json', () => new JsonStorageRepository({ inMemory: true }));

// Also run full suite against live PostgreSQL + Prisma when DATABASE_URL is configured
if (process.env.DATABASE_URL && process.env.SKIP_PRISMA_TESTS !== 'true') {
  registerSuite('prisma', () => new PrismaStorageRepository());
}

if (process.env.REDIS_URL) {
  test('DistributedSecurityStore connects to live Redis (Lua rate limit, brute-force, atomic GETDEL WS ticket)', async () => {
    const tag = crypto.randomBytes(4).toString('hex');
    const store = new DistributedSecurityStore({
      redisUrl: process.env.REDIS_URL,
      keyPrefix: `noteflow:test:${tag}:`,
    });
    // Wait up to 1500ms for Redis ready
    const deadline = Date.now() + 1500;
    while (store.backend !== 'redis' && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 30));
    }
    try {
      assert.equal(store.backend, 'redis', 'Expected live Redis connection');

      const r1 = await store.incrementRateLimit('bucket1', 10_000);
      const r2 = await store.incrementRateLimit('bucket1', 10_000);
      assert.equal(r1.count, 1);
      assert.equal(r2.count, 2);

      const issued = await store.issueWsTicket(
        { userId: 'u1', email: 'u1@test.local', noteId: 'n1', canWrite: true },
        10_000
      );
      const consumed1 = await store.consumeWsTicket(issued.ticket, 'n1');
      assert.equal(consumed1?.userId, 'u1');
      const consumed2 = await store.consumeWsTicket(issued.ticket, 'n1');
      assert.equal(consumed2, null, 'Redis GETDEL must enforce strict single-use ticket');

      for (let i = 0; i < 5; i++) {
        await store.recordBruteForceFailure(`bf.${tag}@test.local`, 5, 5_000);
      }
      const locked = await store.checkBruteForceLock(`bf.${tag}@test.local`);
      assert.equal(locked.locked, true);
      await store.recordBruteForceSuccess(`bf.${tag}@test.local`);
      const unlocked = await store.checkBruteForceLock(`bf.${tag}@test.local`);
      assert.equal(unlocked.locked, false);
    } finally {
      await store.close();
    }
  });
}
