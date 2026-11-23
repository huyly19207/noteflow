import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import {
  CreateFolderSchema,
  CreateNoteSchema,
  LoginSchema,
  RegisterSchema,
  SyncMetadataBatchSchema,
  UpdateNoteMetadataSchema,
  type BacklinkItemDTO,
  type GraphResponseDTO,
  type NoteBlock,
  type WorkspaceDTO,
} from '@note/shared-types';
import {
  blocksToPlainText,
  buildBacklinkSnippet,
  extractInlineTags,
} from '@note/editor-core';
import {
  createYjsDoc,
  readBlocksFromYDoc,
  uint8ArrayToBase64,
  writeBlocksToYDoc,
} from '@note/sync-engine';
import * as Y from 'yjs';
import {
  createRateLimiter,
  hashPassword,
  requireAuth,
  signAccessToken,
  signRefreshToken,
  verifyPassword,
  verifyRefreshToken,
  type AuthenticatedRequest,
} from './security.js';
import { db, rebuildNoteLinks, type StoredNote } from './store.js';

function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || '127.0.0.1';
}

function getUserWorkspaceRole(userId: string, workspaceId: string) {
  return db.state.members.find((m) => m.workspaceId === workspaceId && m.userId === userId) ?? null;
}

function sanitizeNoteForResponse(note: StoredNote) {
  const { yjsStateBase64: _omit, ...rest } = note;
  return rest;
}

export function createApiRouter(): Router {
  const router = Router();
  const authLimiter = createRateLimiter(20, 60_000);

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'note-platform-api', time: new Date().toISOString() });
  });

  // ==========================================
  // AUTH & SESSION HARDENING
  // ==========================================
  router.post('/auth/register', authLimiter, (req: Request, res: Response) => {
    const parsed = RegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ' });
      return;
    }

    const email = parsed.data.email.trim().toLowerCase();
    if (db.state.users.some((u) => u.email === email)) {
      res.status(409).json({ error: 'Email đã được đăng ký' });
      return;
    }

    const now = new Date().toISOString();
    const userId = crypto.randomUUID();
    const workspaceId = crypto.randomUUID();
    const user = {
      id: userId,
      email,
      passwordHash: hashPassword(parsed.data.password),
      fullName: parsed.data.fullName.trim(),
      avatarUrl: null,
      createdAt: now,
    };

    db.state.users.push(user);
    db.state.workspaces.push({
      id: workspaceId,
      name: `Second Brain của ${user.fullName}`,
      type: 'PERSONAL',
      ownerId: userId,
      createdAt: now,
    });
    db.state.members.push({ workspaceId, userId, role: 'OWNER' });
    db.state.quotas.push({
      workspaceId,
      aiTokensUsed: 0,
      aiTokensLimit: 100000,
      storageBytesUsed: 0,
      storageLimit: 1073741824,
      resetAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
    });

    const familyId = crypto.randomUUID();
    const accessToken = signAccessToken(user.id, user.email);
    const refresh = signRefreshToken(user.id, familyId);
    db.state.refreshTokens.push({
      jti: refresh.jti,
      familyId,
      userId: user.id,
      used: false,
      revoked: false,
    });

    db.addAuditLog({
      workspaceId,
      actorId: userId,
      action: 'AUTH_REGISTER',
      targetType: 'user',
      targetId: userId,
      ipAddress: getClientIp(req),
    });

    const { passwordHash: _pw, ...safeUser } = user;
    res.status(201).json({
      user: safeUser,
      accessToken,
      refreshToken: refresh.token,
    });
  });

  router.post('/auth/login', authLimiter, (req: Request, res: Response) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ' });
      return;
    }

    const email = parsed.data.email.trim().toLowerCase();
    const user = db.state.users.find((u) => u.email === email);
    if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
      res.status(401).json({ error: 'Email hoặc mật khẩu không chính xác' });
      return;
    }

    const familyId = crypto.randomUUID();
    const accessToken = signAccessToken(user.id, user.email);
    const refresh = signRefreshToken(user.id, familyId);
    db.state.refreshTokens.push({
      jti: refresh.jti,
      familyId,
      userId: user.id,
      used: false,
      revoked: false,
    });

    db.addAuditLog({
      workspaceId: null,
      actorId: user.id,
      action: 'AUTH_LOGIN',
      targetType: 'user',
      targetId: user.id,
      ipAddress: getClientIp(req),
    });

    const { passwordHash: _pw, ...safeUser } = user;
    res.json({
      user: safeUser,
      accessToken,
      refreshToken: refresh.token,
    });
  });

  router.post('/auth/refresh', authLimiter, (req: Request, res: Response) => {
    const rawToken = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : '';
    const payload = verifyRefreshToken(rawToken);
    if (!payload) {
      res.status(401).json({ error: 'Refresh Token không hợp lệ' });
      return;
    }

    const record = db.state.refreshTokens.find((t) => t.jti === payload.jti);
    if (!record || record.revoked) {
      res.status(401).json({ error: 'Phiên đăng nhập đã bị thu hồi' });
      return;
    }

    // Reuse Detection: if a rotated refresh token is replayed, revoke entire family!
    if (record.used) {
      for (const token of db.state.refreshTokens) {
        if (token.familyId === record.familyId) {
          token.revoked = true;
        }
      }
      db.addAuditLog({
        workspaceId: null,
        actorId: record.userId,
        action: 'AUTH_TOKEN_REUSE_ALERT',
        targetType: 'session_family',
        targetId: record.familyId,
        ipAddress: getClientIp(req),
      });
      res.status(401).json({
        error: 'Phát hiện tái sử dụng token bất thường! Toàn bộ phiên đã bị khóa bảo vệ.',
      });
      return;
    }

    record.used = true;
    const user = db.state.users.find((u) => u.id === record.userId);
    if (!user) {
      res.status(401).json({ error: 'Người dùng không tồn tại' });
      return;
    }

    const nextRefresh = signRefreshToken(user.id, record.familyId);
    db.state.refreshTokens.push({
      jti: nextRefresh.jti,
      familyId: record.familyId,
      userId: user.id,
      used: false,
      revoked: false,
    });
    db.save();

    res.json({
      accessToken: signAccessToken(user.id, user.email),
      refreshToken: nextRefresh.token,
    });
  });

  router.post('/auth/logout', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user!.sub;
    for (const token of db.state.refreshTokens) {
      if (token.userId === userId) {
        token.revoked = true;
      }
    }
    db.addAuditLog({
      workspaceId: null,
      actorId: userId,
      action: 'AUTH_LOGOUT_ALL',
      targetType: 'user',
      targetId: userId,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  });

  router.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = db.state.users.find((u) => u.id === req.user!.sub);
    if (!user) {
      res.status(404).json({ error: 'Không tìm thấy tài khoản' });
      return;
    }
    const { passwordHash: _pw, ...safeUser } = user;
    res.json({ user: safeUser });
  });

  // ==========================================
  // PUBLIC SHARE LINK (NO BACKLINKS / NO GRAPH LEAK)
  // ==========================================
  router.get('/public/notes/:token', (req: Request, res: Response) => {
    const token = req.params.token;
    const note = db.state.notes.find(
      (n) => n.publicToken === token && !n.deletedAt && !n.isEncrypted
    );
    if (!note) {
      res.status(404).json({ error: 'Liên kết chia sẻ không tồn tại hoặc ghi chú được mã hóa E2EE' });
      return;
    }
    res.json({
      id: note.id,
      title: note.title,
      blocks: note.blocks,
      tags: note.tags,
      updatedAt: note.updatedAt,
    });
  });

  // ==========================================
  // WORKSPACES
  // ==========================================
  router.get('/workspaces', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user!.sub;
    const memberships = db.state.members.filter((m) => m.userId === userId);
    const list: WorkspaceDTO[] = memberships
      .map((m) => {
        const ws = db.state.workspaces.find((w) => w.id === m.workspaceId);
        return ws ? { ...ws, role: m.role } : null;
      })
      .filter((w): w is WorkspaceDTO => w !== null);

    res.json({ workspaces: list });
  });

  // ==========================================
  // FOLDERS & NOTES
  // ==========================================
  router.get('/workspaces/:workspaceId/data', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = String(req.params.workspaceId);
    const member = getUserWorkspaceRole(req.user!.sub, workspaceId);
    if (!member) {
      res.status(403).json({ error: 'Bạn không có quyền truy cập Workspace này' });
      return;
    }

    const folders = db.state.folders.filter((f) => f.workspaceId === workspaceId);
    const notes = db.state.notes
      .filter((n) => n.workspaceId === workspaceId)
      .map(sanitizeNoteForResponse);

    res.json({
      folders,
      notes,
      serverTime: new Date().toISOString(),
    });
  });

  router.post('/folders', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = CreateFolderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu thư mục không hợp lệ' });
      return;
    }

    const { workspaceId, name, icon, color, parentId } = parsed.data;
    if (!getUserWorkspaceRole(req.user!.sub, workspaceId)) {
      res.status(403).json({ error: 'Không có quyền trong Workspace này' });
      return;
    }

    const folder = {
      id: parsed.data.id ?? crypto.randomUUID(),
      workspaceId,
      parentId: parentId ?? null,
      name: name.trim(),
      icon: icon ?? '📁',
      color: color ?? '#FBBF24',
      sortOrder: db.state.folders.filter((f) => f.workspaceId === workspaceId).length,
      version: 1,
      deletedAt: null,
      updatedAt: new Date().toISOString(),
    };

    db.state.folders.push(folder);
    db.save();
    res.status(201).json({ folder });
  });

  router.patch('/folders/:folderId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const folder = db.state.folders.find((f) => f.id === req.params.folderId);
    if (!folder) {
      res.status(404).json({ error: 'Không tìm thấy thư mục' });
      return;
    }
    if (!getUserWorkspaceRole(req.user!.sub, folder.workspaceId)) {
      res.status(403).json({ error: 'Không có quyền sửa thư mục này' });
      return;
    }

    if (typeof req.body?.name === 'string' && req.body.name.trim()) {
      folder.name = req.body.name.trim();
    }
    if (typeof req.body?.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.color)) {
      folder.color = req.body.color;
    }
    if (req.body?.deletedAt !== undefined) {
      folder.deletedAt = req.body.deletedAt;
    }
    folder.version += 1;
    folder.updatedAt = new Date().toISOString();
    db.save();

    res.json({ folder });
  });

  router.delete('/folders/:folderId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const folder = db.state.folders.find((f) => f.id === req.params.folderId);
    if (!folder) {
      res.status(404).json({ error: 'Không tìm thấy thư mục' });
      return;
    }
    if (!getUserWorkspaceRole(req.user!.sub, folder.workspaceId)) {
      res.status(403).json({ error: 'Không có quyền xóa thư mục này' });
      return;
    }

    const permanent = req.query.permanent === 'true';
    const now = new Date().toISOString();

    if (permanent) {
      db.state.folders = db.state.folders.filter((f) => f.id !== folder.id);
      for (const note of db.state.notes) {
        if (note.folderId === folder.id) {
          note.folderId = null;
          note.updatedAt = now;
        }
      }
      db.addAuditLog({
        workspaceId: folder.workspaceId,
        actorId: req.user!.sub,
        action: 'FOLDER_PERMANENT_DELETE',
        targetType: 'folder',
        targetId: folder.id,
        ipAddress: getClientIp(req),
      });
      res.json({ ok: true, deletedId: folder.id });
      return;
    }

    folder.deletedAt = now;
    folder.updatedAt = now;
    folder.version += 1;

    // Move child notes safely to Root instead of orphan/FK crash
    for (const note of db.state.notes) {
      if (note.folderId === folder.id) {
        note.folderId = null;
        note.updatedAt = now;
      }
    }
    db.save();
    res.json({ ok: true, folder });
  });

  router.delete(
    '/workspaces/:workspaceId/trash/folders',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const workspaceId = String(req.params.workspaceId);
      if (!getUserWorkspaceRole(req.user!.sub, workspaceId)) {
        res.status(403).json({ error: 'Không có quyền xóa thư mục trong Workspace này' });
        return;
      }

      const trashedIds = new Set(
        db.state.folders
          .filter((f) => f.workspaceId === workspaceId && Boolean(f.deletedAt))
          .map((f) => f.id)
      );

      db.state.folders = db.state.folders.filter(
        (f) => !(f.workspaceId === workspaceId && Boolean(f.deletedAt))
      );

      const now = new Date().toISOString();
      for (const note of db.state.notes) {
        if (note.folderId && trashedIds.has(note.folderId)) {
          note.folderId = null;
          note.updatedAt = now;
        }
      }

      db.addAuditLog({
        workspaceId,
        actorId: req.user!.sub,
        action: 'FOLDER_TRASH_EMPTY',
        targetType: 'workspace',
        targetId: workspaceId,
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true, deletedCount: trashedIds.size });
    }
  );

  router.post('/notes', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = CreateNoteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu ghi chú không hợp lệ' });
      return;
    }

    const data = parsed.data;
    if (!getUserWorkspaceRole(req.user!.sub, data.workspaceId)) {
      res.status(403).json({ error: 'Không có quyền tạo ghi chú trong Workspace này' });
      return;
    }

    const now = new Date().toISOString();
    const isEncrypted = Boolean(data.isEncrypted);
    const blocks: NoteBlock[] = isEncrypted
      ? []
      : data.blocks && data.blocks.length > 0
        ? data.blocks
        : [{ id: `blk_${Date.now()}`, type: 'paragraph', content: '' }];

    const plainText = isEncrypted ? '' : blocksToPlainText(blocks);
    const inlineTags = isEncrypted ? [] : extractInlineTags(plainText);
    const tags = Array.from(new Set([...(data.tags ?? []), ...inlineTags]));

    const doc = createYjsDoc();
    if (!isEncrypted) {
      writeBlocksToYDoc(doc, blocks);
    }

    const validFolder =
      data.folderId &&
      db.state.folders.some(
        (f) => f.id === data.folderId && f.workspaceId === data.workspaceId && !f.deletedAt
      )
        ? data.folderId
        : null;

    const note: StoredNote = {
      id: data.id ?? crypto.randomUUID(),
      workspaceId: data.workspaceId,
      folderId: validFolder,
      authorId: req.user!.sub,
      title: data.title.trim() || 'Ghi chú mới',
      blocks,
      plainText,
      tags,
      isEncrypted,
      encryptedPayload: isEncrypted ? (data.encryptedPayload ?? null) : null,
      isPinned: false,
      isArchived: false,
      publicToken: null,
      version: 1,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
      yjsStateBase64: isEncrypted ? null : uint8ArrayToBase64(Y.encodeStateAsUpdate(doc)),
    };

    db.state.notes.unshift(note);
    rebuildNoteLinks(db.state, note);
    db.save();

    res.status(201).json({ note: sanitizeNoteForResponse(note) });
  });

  // Metadata-only PATCH (Single Source of Truth: content goes through PUT /content or WS Yjs)
  router.patch('/notes/:noteId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const note = db.state.notes.find((n) => n.id === req.params.noteId);
    if (!note) {
      res.status(404).json({ error: 'Không tìm thấy ghi chú' });
      return;
    }
    if (!getUserWorkspaceRole(req.user!.sub, note.workspaceId)) {
      res.status(403).json({ error: 'Không có quyền sửa ghi chú này' });
      return;
    }

    const parsed = UpdateNoteMetadataSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Metadata không hợp lệ' });
      return;
    }

    const updates = parsed.data;
    if (updates.title !== undefined) note.title = updates.title;
    if (updates.folderId !== undefined) {
      const folderExists =
        updates.folderId === null ||
        db.state.folders.some(
          (f) => f.id === updates.folderId && f.workspaceId === note.workspaceId && !f.deletedAt
        );
      note.folderId = folderExists ? updates.folderId : null;
    }
    if (updates.isPinned !== undefined) note.isPinned = updates.isPinned;
    if (updates.isArchived !== undefined) note.isArchived = updates.isArchived;
    if (updates.tags !== undefined && !note.isEncrypted) {
      note.tags = Array.from(new Set(updates.tags.map((t) => t.trim().toLowerCase()).filter(Boolean)));
    }
    if (updates.deletedAt !== undefined) note.deletedAt = updates.deletedAt;

    note.version += 1;
    note.updatedAt = new Date().toISOString();
    rebuildNoteLinks(db.state, note);
    db.save();

    res.json({ note: sanitizeNoteForResponse(note) });
  });

  // Content save endpoint (simulates debounced Yjs snapshot persistence + link parsing)
  router.put('/notes/:noteId/content', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const note = db.state.notes.find((n) => n.id === req.params.noteId);
    if (!note) {
      res.status(404).json({ error: 'Không tìm thấy ghi chú' });
      return;
    }
    if (!getUserWorkspaceRole(req.user!.sub, note.workspaceId)) {
      res.status(403).json({ error: 'Không có quyền sửa nội dung ghi chú này' });
      return;
    }

    const now = new Date().toISOString();
    if (note.isEncrypted) {
      const encryptedPayload =
        typeof req.body?.encryptedPayload === 'string' ? req.body.encryptedPayload : null;
      note.encryptedPayload = encryptedPayload;
      note.blocks = [];
      note.plainText = '';
      note.updatedAt = now;
      note.version += 1;
      // Edit-wins-over-Delete
      if (note.deletedAt) note.deletedAt = null;
      rebuildNoteLinks(db.state, note);
      db.save();
      res.json({ note: sanitizeNoteForResponse(note) });
      return;
    }

    const incomingBlocks = Array.isArray(req.body?.blocks) ? (req.body.blocks as NoteBlock[]) : null;
    const incomingYjsBase64 =
      typeof req.body?.yjsStateBase64 === 'string' ? req.body.yjsStateBase64 : null;

    if (incomingYjsBase64) {
      const doc = createYjsDoc(note.yjsStateBase64);
      Y.applyUpdate(doc, Buffer.from(incomingYjsBase64, 'base64'));
      note.yjsStateBase64 = uint8ArrayToBase64(Y.encodeStateAsUpdate(doc));
      note.blocks = readBlocksFromYDoc(doc);
    } else if (incomingBlocks) {
      const doc = createYjsDoc(note.yjsStateBase64);
      writeBlocksToYDoc(doc, incomingBlocks);
      note.yjsStateBase64 = uint8ArrayToBase64(Y.encodeStateAsUpdate(doc));
      note.blocks = incomingBlocks;
    } else {
      res.status(400).json({ error: 'Thiếu blocks hoặc yjsStateBase64' });
      return;
    }

    if (typeof req.body?.title === 'string') {
      note.title = req.body.title;
    }

    note.plainText = blocksToPlainText(note.blocks);
    const inlineTags = extractInlineTags(note.plainText);
    note.tags = Array.from(new Set([...note.tags, ...inlineTags]));
    note.version += 1;
    note.updatedAt = now;
    if (note.deletedAt) note.deletedAt = null; // Edit-wins-over-Delete

    rebuildNoteLinks(db.state, note);
    db.save();

    res.json({ note: sanitizeNoteForResponse(note) });
  });

  router.delete('/notes/:noteId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const note = db.state.notes.find((n) => n.id === req.params.noteId);
    if (!note) {
      res.status(404).json({ error: 'Không tìm thấy ghi chú' });
      return;
    }
    if (!getUserWorkspaceRole(req.user!.sub, note.workspaceId)) {
      res.status(403).json({ error: 'Không có quyền xóa ghi chú này' });
      return;
    }

    const permanent = req.query.permanent === 'true';
    if (permanent) {
      db.state.notes = db.state.notes.filter((n) => n.id !== note.id);
      db.state.noteLinks = db.state.noteLinks.filter(
        (l) => l.sourceNoteId !== note.id && l.targetNoteId !== note.id
      );
      db.addAuditLog({
        workspaceId: note.workspaceId,
        actorId: req.user!.sub,
        action: 'NOTE_PERMANENT_DELETE',
        targetType: 'note',
        targetId: note.id,
        ipAddress: getClientIp(req),
      });
      res.json({ ok: true, deletedId: note.id });
      return;
    }

    note.deletedAt = new Date().toISOString();
    note.updatedAt = note.deletedAt;
    note.version += 1;
    rebuildNoteLinks(db.state, note);
    db.save();

    res.json({ ok: true, note: sanitizeNoteForResponse(note) });
  });

  // ==========================================
  // OFFLINE METADATA DELTA SYNC (Idempotent + Conflict Safe)
  // ==========================================
  router.post('/sync/metadata', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = SyncMetadataBatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Sync payload không hợp lệ' });
      return;
    }

    const { workspaceId, mutations } = parsed.data;
    if (!getUserWorkspaceRole(req.user!.sub, workspaceId)) {
      res.status(403).json({ error: 'Không có quyền đồng bộ Workspace này' });
      return;
    }

    const appliedIds: string[] = [];
    for (const mut of mutations) {
      if (mut.workspaceId !== workspaceId) continue;
      if (db.state.processedMutationIds.includes(mut.clientMutationId)) {
        appliedIds.push(mut.clientMutationId);
        continue;
      }

      if (mut.entityType === 'folder') {
        const existing = db.state.folders.find(
          (f) => f.id === mut.entityId && f.workspaceId === workspaceId
        );
        if (mut.operation === 'delete' && existing) {
          existing.deletedAt = mut.clientTimestamp;
          existing.updatedAt = new Date().toISOString();
        } else if (mut.operation === 'upsert') {
          if (existing) {
            if (typeof mut.payload.name === 'string') existing.name = mut.payload.name;
            if (typeof mut.payload.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(mut.payload.color)) {
              existing.color = mut.payload.color;
            }
            existing.updatedAt = new Date().toISOString();
          } else {
            db.state.folders.push({
              id: mut.entityId,
              workspaceId,
              parentId: typeof mut.payload.parentId === 'string' ? mut.payload.parentId : null,
              name: typeof mut.payload.name === 'string' ? mut.payload.name : 'Thư mục mới',
              icon: typeof mut.payload.icon === 'string' ? mut.payload.icon : '📁',
              color: typeof mut.payload.color === 'string' ? mut.payload.color : '#FBBF24',
              sortOrder: 0,
              version: 1,
              deletedAt: null,
              updatedAt: new Date().toISOString(),
            });
          }
        }
      } else if (mut.entityType === 'note') {
        const existing = db.state.notes.find(
          (n) => n.id === mut.entityId && n.workspaceId === workspaceId
        );
        if (mut.operation === 'delete' && existing) {
          // Only delete if no newer edit happened on server
          if (new Date(mut.clientTimestamp).getTime() >= new Date(existing.updatedAt).getTime()) {
            existing.deletedAt = mut.clientTimestamp;
            existing.updatedAt = new Date().toISOString();
            rebuildNoteLinks(db.state, existing);
          }
        } else if (mut.operation === 'upsert') {
          const requestedFolderId =
            typeof mut.payload.folderId === 'string' ? mut.payload.folderId : null;
          const folderAlive =
            requestedFolderId !== null &&
            db.state.folders.some(
              (f) => f.id === requestedFolderId && f.workspaceId === workspaceId && !f.deletedAt
            );

          if (existing) {
            if (typeof mut.payload.title === 'string') existing.title = mut.payload.title;
            if (mut.payload.folderId !== undefined) {
              existing.folderId = folderAlive ? requestedFolderId : null;
            }
            if (Array.isArray(mut.payload.blocks) && !existing.isEncrypted) {
              existing.blocks = mut.payload.blocks as NoteBlock[];
              existing.plainText = blocksToPlainText(existing.blocks);
            }
            if (typeof mut.payload.encryptedPayload === 'string' && existing.isEncrypted) {
              existing.encryptedPayload = mut.payload.encryptedPayload;
            }
            // Edit-wins-over-Delete
            if (existing.deletedAt && mut.payload.deletedAt === undefined) {
              existing.deletedAt = null;
            }
            existing.updatedAt = new Date().toISOString();
            existing.version += 1;
            rebuildNoteLinks(db.state, existing);
          } else {
            const isEncrypted = Boolean(mut.payload.isEncrypted);
            const blocks = Array.isArray(mut.payload.blocks)
              ? (mut.payload.blocks as NoteBlock[])
              : [{ id: `blk_${Date.now()}`, type: 'paragraph' as const, content: '' }];
            const plainText = isEncrypted ? '' : blocksToPlainText(blocks);
            const note: StoredNote = {
              id: mut.entityId,
              workspaceId,
              folderId: folderAlive ? requestedFolderId : null,
              authorId: req.user!.sub,
              title: typeof mut.payload.title === 'string' ? mut.payload.title : 'Ghi chú Offline',
              blocks: isEncrypted ? [] : blocks,
              plainText,
              tags: Array.isArray(mut.payload.tags) ? (mut.payload.tags as string[]) : [],
              isEncrypted,
              encryptedPayload:
                typeof mut.payload.encryptedPayload === 'string' ? mut.payload.encryptedPayload : null,
              isPinned: Boolean(mut.payload.isPinned),
              isArchived: false,
              publicToken: null,
              version: 1,
              deletedAt: null,
              createdAt: mut.clientTimestamp,
              updatedAt: new Date().toISOString(),
              yjsStateBase64: null,
            };
            db.state.notes.unshift(note);
            rebuildNoteLinks(db.state, note);
          }
        }
      }

      db.state.processedMutationIds.push(mut.clientMutationId);
      if (db.state.processedMutationIds.length > 1000) {
        db.state.processedMutationIds.shift();
      }
      appliedIds.push(mut.clientMutationId);
    }

    db.save();
    res.json({
      appliedMutationIds: appliedIds,
      folders: db.state.folders.filter((f) => f.workspaceId === workspaceId),
      notes: db.state.notes
        .filter((n) => n.workspaceId === workspaceId)
        .map(sanitizeNoteForResponse),
      serverTime: new Date().toISOString(),
    });
  });

  // ==========================================
  // BACKLINKS & KNOWLEDGE GRAPH VIEW
  // ==========================================
  router.get('/notes/:noteId/backlinks', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const target = db.state.notes.find((n) => n.id === req.params.noteId);
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy ghi chú' });
      return;
    }
    if (!getUserWorkspaceRole(req.user!.sub, target.workspaceId)) {
      res.status(403).json({ error: 'Không có quyền truy cập ghi chú này' });
      return;
    }

    const incoming = db.state.noteLinks.filter((l) => l.targetNoteId === target.id);
    const linkedMentions: BacklinkItemDTO[] = [];

    for (const edge of incoming) {
      const source = db.state.notes.find(
        (n) =>
          n.id === edge.sourceNoteId &&
          n.workspaceId === target.workspaceId &&
          !n.deletedAt &&
          !n.isEncrypted
      );
      if (source) {
        linkedMentions.push({
          sourceNoteId: source.id,
          title: source.title,
          snippet: buildBacklinkSnippet(source.plainText, target.title),
          updatedAt: source.updatedAt,
        });
      }
    }

    res.json({ linkedMentions });
  });

  router.get('/workspaces/:workspaceId/graph', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = String(req.params.workspaceId);
    if (!getUserWorkspaceRole(req.user!.sub, workspaceId)) {
      res.status(403).json({ error: 'Không có quyền xem Graph của Workspace này' });
      return;
    }

    const centerNoteId =
      typeof req.query.centerNoteId === 'string' ? req.query.centerNoteId : null;
    const activeNotes = db.state.notes.filter(
      (n) => n.workspaceId === workspaceId && !n.deletedAt && !n.isArchived
    );
    const noteIdSet = new Set(activeNotes.map((n) => n.id));
    let edges = db.state.noteLinks
      .filter((l) => noteIdSet.has(l.sourceNoteId) && noteIdSet.has(l.targetNoteId))
      .map((l) => ({ source: l.sourceNoteId, target: l.targetNoteId }));

    let filteredNotes = activeNotes;
    if (centerNoteId && noteIdSet.has(centerNoteId)) {
      const neighborIds = new Set<string>([centerNoteId]);
      for (const edge of edges) {
        if (edge.source === centerNoteId) neighborIds.add(edge.target);
        if (edge.target === centerNoteId) neighborIds.add(edge.source);
      }
      filteredNotes = activeNotes.filter((n) => neighborIds.has(n.id));
      edges = edges.filter((e) => neighborIds.has(e.source) && neighborIds.has(e.target));
    }

    const degreeMap = new Map<string, number>();
    for (const edge of edges) {
      degreeMap.set(edge.source, (degreeMap.get(edge.source) ?? 0) + 1);
      degreeMap.set(edge.target, (degreeMap.get(edge.target) ?? 0) + 1);
    }

    const graph: GraphResponseDTO = {
      nodes: filteredNotes.map((n) => ({
        id: n.id,
        title: n.isEncrypted ? `🔒 ${n.title}` : n.title,
        folderId: n.folderId,
        tags: n.tags,
        linkCount: degreeMap.get(n.id) ?? 0,
        isEncrypted: n.isEncrypted,
      })),
      edges,
    };

    res.json(graph);
  });

  // ==========================================
  // FULL-TEXT SEARCH & PUBLIC SHARE
  // ==========================================
  router.get('/search', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = String(req.query.workspaceId || '');
    const q = String(req.query.q || '').trim().toLowerCase();
    const tag = String(req.query.tag || '').trim().toLowerCase();

    if (!workspaceId || !getUserWorkspaceRole(req.user!.sub, workspaceId)) {
      res.status(403).json({ error: 'Không có quyền tìm kiếm Workspace này' });
      return;
    }

    const results = db.state.notes
      .filter((n) => {
        if (n.workspaceId !== workspaceId || n.deletedAt) return false;
        if (tag && !n.tags.includes(tag)) return false;
        if (!q) return true;
        if (n.isEncrypted) return n.title.toLowerCase().includes(q);
        return (
          n.title.toLowerCase().includes(q) ||
          n.plainText.toLowerCase().includes(q) ||
          n.tags.some((t) => t.includes(q))
        );
      })
      .map(sanitizeNoteForResponse);

    res.json({ results });
  });

  router.post('/notes/:noteId/share', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const note = db.state.notes.find((n) => n.id === req.params.noteId);
    if (!note) {
      res.status(404).json({ error: 'Không tìm thấy ghi chú' });
      return;
    }
    if (!getUserWorkspaceRole(req.user!.sub, note.workspaceId)) {
      res.status(403).json({ error: 'Không có quyền chia sẻ ghi chú này' });
      return;
    }
    if (note.isEncrypted) {
      res.status(400).json({ error: 'Không thể chia sẻ công khai ghi chú đang mã hóa E2EE' });
      return;
    }

    const enabled = req.body?.enabled !== false;
    note.publicToken = enabled ? note.publicToken || crypto.randomBytes(12).toString('hex') : null;
    note.updatedAt = new Date().toISOString();

    db.addAuditLog({
      workspaceId: note.workspaceId,
      actorId: req.user!.sub,
      action: enabled ? 'SHARE_PUBLIC_ENABLE' : 'SHARE_PUBLIC_DISABLE',
      targetType: 'note',
      targetId: note.id,
      ipAddress: getClientIp(req),
    });

    res.json({ publicToken: note.publicToken });
  });

  // ==========================================
  // SECURITY AUDIT LOGS & QUOTA
  // ==========================================
  router.get('/workspaces/:workspaceId/security', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const workspaceId = String(req.params.workspaceId);
    if (!getUserWorkspaceRole(req.user!.sub, workspaceId)) {
      res.status(403).json({ error: 'Không có quyền xem nhật ký bảo mật' });
      return;
    }

    const quota = db.state.quotas.find((q) => q.workspaceId === workspaceId) ?? null;
    const logs = db.state.auditLogs
      .filter((l) => l.workspaceId === workspaceId || l.actorId === req.user!.sub)
      .slice(0, 25);

    res.json({ quota, auditLogs: logs });
  });

  return router;
}
