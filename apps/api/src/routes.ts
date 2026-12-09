import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import {
  AiAskSchema,
  AiTransformSchema,
  CreateFolderSchema,
  CreateNoteSchema,
  CreateWorkspaceSchema,
  ImportMarkdownSchema,
  InviteWorkspaceMemberSchema,
  LoginSchema,
  RegisterSchema,
  RequestAttachmentUploadSchema,
  ShareNoteSchema,
  SyncMetadataBatchSchema,
  UpdateNoteMetadataSchema,
  UpdateWorkspaceMemberRoleSchema,
  type NoteBlock,
  type NoteDTO,
  type WorkspaceRole,
} from '@note/shared-types';
import { blocksToMarkdown } from '@note/editor-core';
import {
  clearRefreshTokenCookie,
  createDistributedRateLimiter,
  decryptAppSecret,
  DUMMY_PASSWORD_HASH,
  encryptAppSecret,
  hashPassword,
  isAllowedAttachmentMimeType,
  parseCookies,
  REFRESH_COOKIE_NAME,
  requireAuth,
  sanitizeFileName,
  setRefreshTokenCookie,
  signAccessToken,
  signAttachmentDownloadToken,
  signAttachmentUploadToken,
  signRefreshToken,
  verifyAccessToken,
  verifyAttachmentDownloadToken,
  verifyAttachmentMagicBytes,
  verifyAttachmentUploadToken,
  verifyPassword,
  verifyRefreshToken,
  type AuthenticatedRequest,
} from './security.js';
import {
  buildOtpAuthUri,
  consumeBackupCode,
  generateBackupCodes,
  generateTotpSecret,
  hashBackupCode,
  verifyTotpCodeWithStep,
} from './totp.js';
import { DistributedSecurityStore } from './services/redis-store.js';
import type { StorageRepository, StoredUser } from './repository/types.js';
import {
  embedSingleText,
  extractSuggestedTagsFromText,
  indexNoteEmbeddings,
  runAiTransform,
  streamRagAnswer,
} from './services/ai-service.js';
import { hybridSearchNotes, MeilisearchService } from './services/search-service.js';
import { parseObsidianMarkdown, renderSafeNoteHtml } from './services/import-export.js';

const UPLOADS_DIR = path.resolve(process.cwd(), 'data', 'uploads');
const MAX_DB_ATTACHMENT_BACKUP_BYTES = 5 * 1024 * 1024; // Persist up to 5MB in DB for ephemeral free hosting

function resolvePublicApiBase(req: Request): string {
  const configured = process.env.PUBLIC_API_URL?.trim().replace(/\/+$/, '');
  if (configured) return configured;
  return `${req.protocol}://${req.get('host')}`;
}

function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || '127.0.0.1';
}

function asyncRoute(
  fn: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void fn(req as AuthenticatedRequest, res, next).catch(next);
  };
}

function canManageWorkspace(role: WorkspaceRole): boolean {
  return role === 'OWNER' || role === 'ADMIN';
}

async function getNoteAccess(
  repo: StorageRepository,
  userId: string,
  note: { id: string; workspaceId: string }
): Promise<'owner_or_member' | 'edit' | 'comment' | 'view' | null> {
  const member = await repo.getWorkspaceMember(note.workspaceId, userId);
  if (member) return 'owner_or_member';

  const perm = await repo.getUserNoteSharePermission(note.id, userId);
  if (perm === 'EDIT') return 'edit';
  if (perm === 'COMMENT') return 'comment';
  if (perm === 'VIEW') return 'view';
  return null;
}

function getLocalAttachmentPath(attachmentId: string): string {
  const safeId = attachmentId.replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(UPLOADS_DIR, `${safeId}.bin`);
}

const ATTACHMENT_SIGNED_URL_TTL_MS = 30 * 60_000; // 30 minutes (short-lived, refreshable via /signed-url)

function toSafeUser(user: StoredUser) {
  const {
    passwordHash: _pw,
    totpSecret,
    totpLastStep: _step,
    totpBackupCodes,
    ...rest
  } = user;
  return {
    ...rest,
    totpEnabled: Boolean(totpSecret),
    backupCodesRemaining: Array.isArray(totpBackupCodes) ? totpBackupCodes.length : 0,
  };
}

export function createApiRouter(
  repo: StorageRepository,
  options?: { disableRateLimit?: boolean; securityStore?: DistributedSecurityStore }
): Router {
  const router = Router();
  const meili = new MeilisearchService();
  const securityStore = options?.securityStore ?? new DistributedSecurityStore({ disableRedis: true });
  const pendingTotpSetups = new Map<string, { secret: string; expiresAt: number }>();
  const pendingIndexTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const passThrough = (_req: Request, _res: Response, next: NextFunction) => next();
  const authLimiter = options?.disableRateLimit
    ? passThrough
    : createDistributedRateLimiter(securityStore, 'auth', 20, 60_000);
  const aiLimiter = options?.disableRateLimit
    ? passThrough
    : createDistributedRateLimiter(securityStore, 'ai', 30, 60_000);
  const heavyLimiter = options?.disableRateLimit
    ? passThrough
    : createDistributedRateLimiter(securityStore, 'heavy', 15, 60_000);

  const syncNoteIndexes = async (note: NoteDTO): Promise<void> => {
    await Promise.all([
      indexNoteEmbeddings(repo, note).catch(() => {}),
      meili.indexNote(note).catch(() => {}),
    ]);
  };

  /**
   * Non-blocking debounced background indexing so note save/edit REST latency stays < 25ms.
   */
  const scheduleBackgroundIndex = (note: NoteDTO): void => {
    const existing = pendingIndexTimers.get(note.id);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      pendingIndexTimers.delete(note.id);
      void syncNoteIndexes(note);
    }, 350);
    timer.unref?.();
    pendingIndexTimers.set(note.id, timer);
  };

  router.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'note-platform-api',
      driver: repo.driverName,
      securityBackend: securityStore.backend,
      time: new Date().toISOString(),
    });
  });

  // ==========================================
  // AUTH & SESSION HARDENING
  // ==========================================
  router.post(
    '/auth/register',
    authLimiter,
    asyncRoute(async (req, res) => {
      const parsed = RegisterSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ' });
        return;
      }

      const email = parsed.data.email.trim().toLowerCase();
      if (await repo.findUserByEmail(email)) {
        res.status(409).json({ error: 'Email đã được đăng ký' });
        return;
      }

      const { user, workspaceId } = await repo.createUserWithPersonalWorkspace({
        email,
        passwordHash: await hashPassword(parsed.data.password),
        fullName: parsed.data.fullName.trim(),
      });

      const familyId = crypto.randomUUID();
      const accessToken = signAccessToken(user.id, user.email);
      const refresh = signRefreshToken(user.id, familyId);
      await repo.createRefreshToken({
        jti: refresh.jti,
        familyId,
        userId: user.id,
        used: false,
        revoked: false,
        expiresAt: refresh.expiresAt,
      });

      await repo.addAuditLog({
        workspaceId,
        actorId: user.id,
        action: 'AUTH_REGISTER',
        targetType: 'user',
        targetId: user.id,
        ipAddress: getClientIp(req),
      });

      setRefreshTokenCookie(res, refresh.token);
      res.status(201).json({
        user: toSafeUser(user),
        accessToken,
        refreshToken: refresh.token,
      });
    })
  );

  router.post(
    '/auth/login',
    authLimiter,
    asyncRoute(async (req, res) => {
      const parsed = LoginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ' });
        return;
      }

      const email = parsed.data.email.trim().toLowerCase();
      const lockState = await securityStore.checkBruteForceLock(email);
      if (lockState.locked) {
        res.setHeader('Retry-After', String(lockState.retryAfterSec));
        res.status(429).json({
          error: `Tài khoản tạm khóa bảo vệ do đăng nhập sai nhiều lần. Vui lòng thử lại sau ${lockState.retryAfterSec} giây.`,
        });
        return;
      }

      const user = await repo.findUserByEmail(email);
      // Always execute async scrypt even when user is missing to neutralize timing-based email enumeration
      const passwordValid = await verifyPassword(
        parsed.data.password,
        user?.passwordHash ?? DUMMY_PASSWORD_HASH
      );
      if (!user || !passwordValid) {
        const fail = await securityStore.recordBruteForceFailure(email, 5, 30_000);
        if (fail.newlyLocked && user) {
          await repo.addAuditLog({
            workspaceId: null,
            actorId: user.id,
            action: 'AUTH_BRUTE_FORCE_LOCKOUT',
            targetType: 'user',
            targetId: user.id,
            ipAddress: getClientIp(req),
          });
        }
        res.status(401).json({ error: 'Email hoặc mật khẩu không chính xác' });
        return;
      }

      // Enforce 2FA (TOTP RFC 6238 with 30s replay defense OR one-time Backup Recovery Code)
      if (user.totpSecret) {
        const rawCode = (parsed.data.backupCode || parsed.data.totpCode || '').trim();
        if (!rawCode) {
          res.status(401).json({
            error: 'Tài khoản đã bật bảo mật 2 lớp (2FA). Vui lòng nhập mã 6 số hoặc mã dự phòng.',
            requires2fa: true,
          });
          return;
        }

        const plainSecret = decryptAppSecret(user.totpSecret);
        let verified2fa = false;

        if (/^\d{6}$/.test(rawCode)) {
          const check = verifyTotpCodeWithStep(plainSecret, rawCode, user.totpLastStep ?? null);
          if (check.valid && check.step !== null) {
            await repo.updateUserTotpState(user.id, { totpLastStep: check.step });
            verified2fa = true;
          }
        } else {
          const backupRes = consumeBackupCode(rawCode, user.totpBackupCodes ?? []);
          if (backupRes.matched) {
            await repo.updateUserTotpState(user.id, { totpBackupCodes: backupRes.remainingHashes });
            user.totpBackupCodes = backupRes.remainingHashes;
            await repo.addAuditLog({
              workspaceId: null,
              actorId: user.id,
              action: 'AUTH_2FA_BACKUP_CODE_USED',
              targetType: 'user',
              targetId: user.id,
              ipAddress: getClientIp(req),
            });
            verified2fa = true;
          }
        }

        if (!verified2fa) {
          await securityStore.recordBruteForceFailure(email, 5, 30_000);
          res.status(401).json({
            error: 'Mã xác thực 2FA không chính xác, đã được sử dụng hoặc đã hết hạn',
            requires2fa: true,
          });
          return;
        }
      }

      await securityStore.recordBruteForceSuccess(email);

      const familyId = crypto.randomUUID();
      const accessToken = signAccessToken(user.id, user.email);
      const refresh = signRefreshToken(user.id, familyId);
      await repo.createRefreshToken({
        jti: refresh.jti,
        familyId,
        userId: user.id,
        used: false,
        revoked: false,
        expiresAt: refresh.expiresAt,
      });

      await repo.addAuditLog({
        workspaceId: null,
        actorId: user.id,
        action: 'AUTH_LOGIN',
        targetType: 'user',
        targetId: user.id,
        ipAddress: getClientIp(req),
      });

      setRefreshTokenCookie(res, refresh.token);
      res.json({
        user: toSafeUser(user),
        accessToken,
        refreshToken: refresh.token,
      });
    })
  );

  router.post(
    '/auth/refresh',
    authLimiter,
    asyncRoute(async (req, res) => {
      const cookies = parseCookies(req);
      const rawToken =
        (typeof req.body?.refreshToken === 'string' && req.body.refreshToken.trim()) ||
        cookies[REFRESH_COOKIE_NAME] ||
        '';
      const payload = verifyRefreshToken(rawToken);
      if (!payload) {
        clearRefreshTokenCookie(res);
        res.status(401).json({ error: 'Refresh Token không hợp lệ' });
        return;
      }

      const record = await repo.findRefreshToken(payload.jti);
      if (!record || record.revoked) {
        clearRefreshTokenCookie(res);
        res.status(401).json({ error: 'Phiên đăng nhập đã bị thu hồi' });
        return;
      }

      // Reuse Detection: replay of an already-rotated refresh token revokes the entire session family
      if (record.used) {
        await repo.revokeRefreshTokenFamily(record.familyId);
        clearRefreshTokenCookie(res);
        await repo.addAuditLog({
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

      await repo.markRefreshTokenUsed(record.jti);
      const user = await repo.findUserById(record.userId);
      if (!user) {
        clearRefreshTokenCookie(res);
        res.status(401).json({ error: 'Người dùng không tồn tại' });
        return;
      }

      const nextRefresh = signRefreshToken(user.id, record.familyId);
      await repo.createRefreshToken({
        jti: nextRefresh.jti,
        familyId: record.familyId,
        userId: user.id,
        used: false,
        revoked: false,
        expiresAt: nextRefresh.expiresAt,
      });

      setRefreshTokenCookie(res, nextRefresh.token);
      res.json({
        accessToken: signAccessToken(user.id, user.email),
        refreshToken: nextRefresh.token,
      });
    })
  );

  router.post(
    '/auth/logout',
    requireAuth,
    asyncRoute(async (req, res) => {
      const userId = req.user!.sub;
      await repo.revokeAllUserRefreshTokens(userId);
      clearRefreshTokenCookie(res);
      await repo.addAuditLog({
        workspaceId: null,
        actorId: userId,
        action: 'AUTH_LOGOUT_ALL',
        targetType: 'user',
        targetId: userId,
        ipAddress: getClientIp(req),
      });
      res.json({ ok: true });
    })
  );

  router.get(
    '/auth/me',
    requireAuth,
    asyncRoute(async (req, res) => {
      const user = await repo.findUserById(req.user!.sub);
      if (!user) {
        res.status(404).json({ error: 'Không tìm thấy tài khoản' });
        return;
      }
      res.json({ user: toSafeUser(user) });
    })
  );

  // ==========================================
  // 2FA TOTP (RFC 6238 — Google/Microsoft Authenticator)
  // ==========================================
  router.post(
    '/auth/2fa/setup',
    requireAuth,
    asyncRoute(async (req, res) => {
      const user = await repo.findUserById(req.user!.sub);
      if (!user) {
        res.status(404).json({ error: 'Không tìm thấy tài khoản' });
        return;
      }
      const secret = generateTotpSecret();
      if (pendingTotpSetups.size > 5000) pendingTotpSetups.clear();
      pendingTotpSetups.set(user.id, { secret, expiresAt: Date.now() + 10 * 60_000 });
      res.json({
        secret,
        otpauthUri: buildOtpAuthUri(user.email, secret),
      });
    })
  );

  router.post(
    '/auth/2fa/verify',
    requireAuth,
    asyncRoute(async (req, res) => {
      const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
      const pending = pendingTotpSetups.get(req.user!.sub);
      if (!pending || Date.now() > pending.expiresAt) {
        res.status(400).json({ error: 'Phiên thiết lập 2FA đã hết hạn, vui lòng khởi tạo lại' });
        return;
      }
      const check = verifyTotpCodeWithStep(pending.secret, code, null);
      if (!check.valid || check.step === null) {
        res.status(400).json({ error: 'Mã xác thực 6 số không chính xác' });
        return;
      }
      const backupCodes = generateBackupCodes(10);
      const backupCodeHashes = backupCodes.map(hashBackupCode);
      await repo.setUserTotpSecret(req.user!.sub, encryptAppSecret(pending.secret), {
        totpLastStep: check.step,
        totpBackupCodes: backupCodeHashes,
      });
      pendingTotpSetups.delete(req.user!.sub);
      await repo.addAuditLog({
        workspaceId: null,
        actorId: req.user!.sub,
        action: 'AUTH_2FA_ENABLED',
        targetType: 'user',
        targetId: req.user!.sub,
        ipAddress: getClientIp(req),
      });
      res.json({ ok: true, totpEnabled: true, backupCodes });
    })
  );

  router.post(
    '/auth/2fa/disable',
    requireAuth,
    asyncRoute(async (req, res) => {
      const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
      const user = await repo.findUserById(req.user!.sub);
      if (!user || !user.totpSecret) {
        res.status(400).json({ error: 'Tài khoản chưa bật 2FA' });
        return;
      }
      const plainSecret = decryptAppSecret(user.totpSecret);
      const totpCheck = verifyTotpCodeWithStep(plainSecret, code, user.totpLastStep ?? null);
      const backupCheck = totpCheck.valid
        ? { matched: false, remainingHashes: user.totpBackupCodes ?? [] }
        : consumeBackupCode(code, user.totpBackupCodes ?? []);
      if (!totpCheck.valid && !backupCheck.matched) {
        res.status(401).json({ error: 'Mã xác thực 2FA không chính xác hoặc đã sử dụng' });
        return;
      }
      await repo.setUserTotpSecret(user.id, null);
      await repo.addAuditLog({
        workspaceId: null,
        actorId: user.id,
        action: 'AUTH_2FA_DISABLED',
        targetType: 'user',
        targetId: user.id,
        ipAddress: getClientIp(req),
      });
      res.json({ ok: true, totpEnabled: false });
    })
  );

  // ==========================================
  // ONE-TIME WEBSOCKET HANDSHAKE TICKET (NO JWT IN URL QUERY)
  // ==========================================
  router.post(
    '/ws/ticket',
    requireAuth,
    asyncRoute(async (req, res) => {
      const noteId = typeof req.body?.noteId === 'string' ? req.body.noteId.trim() : '';
      if (!noteId) {
        res.status(400).json({ error: 'Thiếu noteId' });
        return;
      }
      const note = await repo.findNoteById(noteId);
      if (!note) {
        res.status(404).json({ error: 'Không tìm thấy ghi chú' });
        return;
      }
      const access = await getNoteAccess(repo, req.user!.sub, note);
      if (!access) {
        res.status(403).json({ error: 'Không có quyền kết nối đồng bộ ghi chú này' });
        return;
      }
      const canWrite = access === 'owner_or_member' || access === 'edit';
      const issued = await securityStore.issueWsTicket({
        userId: req.user!.sub,
        email: req.user!.email,
        noteId,
        canWrite,
      });
      res.status(201).json(issued);
    })
  );

  // ==========================================
  // PUBLIC SHARE LINK (NO BACKLINKS / NO GRAPH LEAK)
  // ==========================================
  router.get(
    '/public/notes/:token',
    asyncRoute(async (req, res) => {
      const token = String(req.params.token);
      const note = await repo.getPublicNoteByToken(token);
      if (!note) {
        res
          .status(404)
          .json({ error: 'Liên kết chia sẻ không tồn tại, đã hết hạn hoặc ghi chú được mã hóa E2EE' });
        return;
      }
      const etag = `"pub-${crypto
        .createHash('sha1')
        .update(`${note.id}:${note.updatedAt}`)
        .digest('hex')
        .slice(0, 16)}"`;
      res.setHeader('ETag', etag);
      res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
      if (req.headers['if-none-match'] === etag) {
        res.status(304).end();
        return;
      }
      res.json(note);
    })
  );

  // ==========================================
  // WORKSPACES & TEAM RBAC
  // ==========================================
  router.get(
    '/workspaces',
    requireAuth,
    asyncRoute(async (req, res) => {
      const workspaces = await repo.getUserWorkspaces(req.user!.sub);
      res.json({ workspaces });
    })
  );

  router.post(
    '/workspaces',
    requireAuth,
    asyncRoute(async (req, res) => {
      const parsed = CreateWorkspaceSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu Workspace không hợp lệ' });
        return;
      }
      const workspace = await repo.createWorkspace({
        name: parsed.data.name,
        type: parsed.data.type,
        ownerId: req.user!.sub,
      });
      await repo.addAuditLog({
        workspaceId: workspace.id,
        actorId: req.user!.sub,
        action: 'WORKSPACE_CREATE',
        targetType: 'workspace',
        targetId: workspace.id,
        ipAddress: getClientIp(req),
      });
      res.status(201).json({ workspace });
    })
  );

  router.get(
    '/workspaces/:workspaceId/members',
    requireAuth,
    asyncRoute(async (req, res) => {
      const workspaceId = String(req.params.workspaceId);
      const actor = await repo.getWorkspaceMember(workspaceId, req.user!.sub);
      if (!actor) {
        res.status(403).json({ error: 'Bạn không có quyền truy cập Workspace này' });
        return;
      }
      const members = await repo.listWorkspaceMembers(workspaceId);
      res.json({ members });
    })
  );

  router.post(
    '/workspaces/:workspaceId/members',
    requireAuth,
    asyncRoute(async (req, res) => {
      const workspaceId = String(req.params.workspaceId);
      const actor = await repo.getWorkspaceMember(workspaceId, req.user!.sub);
      if (!actor || !canManageWorkspace(actor.role)) {
        res.status(403).json({ error: 'Chỉ OWNER hoặc ADMIN mới được mời thành viên' });
        return;
      }

      const parsed = InviteWorkspaceMemberSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Thông tin mời không hợp lệ' });
        return;
      }

      const targetUser = await repo.findUserByEmail(parsed.data.email.trim().toLowerCase());
      if (!targetUser) {
        res.status(404).json({ error: 'Không tìm thấy tài khoản với email này' });
        return;
      }

      const existing = await repo.getWorkspaceMember(workspaceId, targetUser.id);
      if (existing?.role === 'OWNER') {
        res.status(400).json({ error: 'Không thể thay đổi quyền của chủ sở hữu Workspace' });
        return;
      }

      const member = await repo.upsertWorkspaceMember({
        workspaceId,
        userId: targetUser.id,
        role: parsed.data.role,
      });

      await repo.addAuditLog({
        workspaceId,
        actorId: req.user!.sub,
        action: 'WORKSPACE_MEMBER_INVITE',
        targetType: 'user',
        targetId: targetUser.id,
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ member });
    })
  );

  router.patch(
    '/workspaces/:workspaceId/members/:userId',
    requireAuth,
    asyncRoute(async (req, res) => {
      const workspaceId = String(req.params.workspaceId);
      const targetUserId = String(req.params.userId);
      const actor = await repo.getWorkspaceMember(workspaceId, req.user!.sub);
      if (!actor || actor.role !== 'OWNER') {
        res.status(403).json({ error: 'Chỉ OWNER mới được thay đổi vai trò thành viên' });
        return;
      }

      const parsed = UpdateWorkspaceMemberRoleSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Vai trò không hợp lệ' });
        return;
      }

      const currentMembers = await repo.listWorkspaceMembers(workspaceId);
      const target = currentMembers.find((m) => m.userId === targetUserId);
      if (!target) {
        res.status(404).json({ error: 'Thành viên không thuộc Workspace này' });
        return;
      }

      const ownerCount = currentMembers.filter((m) => m.role === 'OWNER').length;
      if (target.role === 'OWNER' && parsed.data.role !== 'OWNER' && ownerCount <= 1) {
        res.status(400).json({ error: 'Workspace phải có ít nhất một OWNER' });
        return;
      }

      const member = await repo.upsertWorkspaceMember({
        workspaceId,
        userId: targetUserId,
        role: parsed.data.role,
      });

      await repo.addAuditLog({
        workspaceId,
        actorId: req.user!.sub,
        action: 'WORKSPACE_MEMBER_ROLE_CHANGE',
        targetType: 'user',
        targetId: targetUserId,
        ipAddress: getClientIp(req),
      });

      res.json({ member });
    })
  );

  router.delete(
    '/workspaces/:workspaceId/members/:userId',
    requireAuth,
    asyncRoute(async (req, res) => {
      const workspaceId = String(req.params.workspaceId);
      const targetUserId = String(req.params.userId);
      const actor = await repo.getWorkspaceMember(workspaceId, req.user!.sub);
      if (!actor) {
        res.status(403).json({ error: 'Bạn không thuộc Workspace này' });
        return;
      }

      const isSelf = targetUserId === req.user!.sub;
      if (!isSelf && !canManageWorkspace(actor.role)) {
        res.status(403).json({ error: 'Bạn không có quyền xóa thành viên khác' });
        return;
      }

      const members = await repo.listWorkspaceMembers(workspaceId);
      const target = members.find((m) => m.userId === targetUserId);
      if (!target) {
        res.status(404).json({ error: 'Thành viên không tồn tại trong Workspace' });
        return;
      }

      if (target.role === 'OWNER') {
        const ownerCount = members.filter((m) => m.role === 'OWNER').length;
        if (ownerCount <= 1 || actor.role !== 'OWNER') {
          res.status(403).json({ error: 'Không thể xóa OWNER duy nhất của Workspace' });
          return;
        }
      }
      if (actor.role === 'ADMIN' && target.role === 'ADMIN' && !isSelf) {
        res.status(403).json({ error: 'ADMIN không thể xóa ADMIN khác' });
        return;
      }

      await repo.removeWorkspaceMember(workspaceId, targetUserId);
      await repo.addAuditLog({
        workspaceId,
        actorId: req.user!.sub,
        action: 'WORKSPACE_MEMBER_REMOVE',
        targetType: 'user',
        targetId: targetUserId,
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    })
  );

  // ==========================================
  // FOLDERS & NOTES
  // ==========================================
  router.get(
    '/workspaces/:workspaceId/data',
    requireAuth,
    asyncRoute(async (req, res) => {
      const workspaceId = String(req.params.workspaceId);
      const member = await repo.getWorkspaceMember(workspaceId, req.user!.sub);
      if (!member) {
        res.status(403).json({ error: 'Bạn không có quyền truy cập Workspace này' });
        return;
      }

      const summaryOnly = req.query.summary === 'true';
      const { folders, notes } = await repo.getWorkspaceData(workspaceId);
      const responseNotes = summaryOnly
        ? notes.map((n) => ({
            ...n,
            blocks: [],
            plainText: n.plainText.slice(0, 160),
          }))
        : notes;

      res.json({
        folders,
        notes: responseNotes,
        summaryOnly,
        serverTime: new Date().toISOString(),
      });
    })
  );

  router.post(
    '/folders',
    requireAuth,
    asyncRoute(async (req, res) => {
      const parsed = CreateFolderSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu thư mục không hợp lệ' });
        return;
      }

      const { workspaceId, name, icon, color, parentId, id } = parsed.data;
      if (!(await repo.getWorkspaceMember(workspaceId, req.user!.sub))) {
        res.status(403).json({ error: 'Không có quyền trong Workspace này' });
        return;
      }

      const folder = await repo.createFolder({ id, workspaceId, parentId, name, icon, color });
      res.status(201).json({ folder });
    })
  );

  router.patch(
    '/folders/:folderId',
    requireAuth,
    asyncRoute(async (req, res) => {
      const folder = await repo.findFolderById(String(req.params.folderId));
      if (!folder) {
        res.status(404).json({ error: 'Không tìm thấy thư mục' });
        return;
      }
      if (!(await repo.getWorkspaceMember(folder.workspaceId, req.user!.sub))) {
        res.status(403).json({ error: 'Không có quyền sửa thư mục này' });
        return;
      }

      const patch: { name?: string; color?: string | null; deletedAt?: string | null } = {};
      if (typeof req.body?.name === 'string' && req.body.name.trim()) {
        patch.name = req.body.name.trim();
      }
      if (typeof req.body?.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.color)) {
        patch.color = req.body.color;
      }
      if (req.body?.deletedAt !== undefined) {
        patch.deletedAt = req.body.deletedAt;
      }

      const updated = await repo.updateFolder(folder.id, patch);
      res.json({ folder: updated });
    })
  );

  router.delete(
    '/folders/:folderId',
    requireAuth,
    asyncRoute(async (req, res) => {
      const folder = await repo.findFolderById(String(req.params.folderId));
      if (!folder) {
        res.status(404).json({ error: 'Không tìm thấy thư mục' });
        return;
      }
      if (!(await repo.getWorkspaceMember(folder.workspaceId, req.user!.sub))) {
        res.status(403).json({ error: 'Không có quyền xóa thư mục này' });
        return;
      }

      const permanent = req.query.permanent === 'true';
      const result = await repo.deleteFolder(folder.id, permanent);
      if (permanent) {
        await repo.addAuditLog({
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
      res.json({ ok: true, folder: result.folder });
    })
  );

  router.delete(
    '/workspaces/:workspaceId/trash/folders',
    requireAuth,
    asyncRoute(async (req, res) => {
      const workspaceId = String(req.params.workspaceId);
      if (!(await repo.getWorkspaceMember(workspaceId, req.user!.sub))) {
        res.status(403).json({ error: 'Không có quyền xóa thư mục trong Workspace này' });
        return;
      }

      const deletedCount = await repo.emptyTrashedFolders(workspaceId);
      await repo.addAuditLog({
        workspaceId,
        actorId: req.user!.sub,
        action: 'FOLDER_TRASH_EMPTY',
        targetType: 'workspace',
        targetId: workspaceId,
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true, deletedCount });
    })
  );

  router.get(
    '/notes/:noteId',
    requireAuth,
    asyncRoute(async (req, res) => {
      const note = await repo.findNoteById(String(req.params.noteId));
      if (!note) {
        res.status(404).json({ error: 'Không tìm thấy ghi chú' });
        return;
      }
      const access = await getNoteAccess(repo, req.user!.sub, note);
      if (!access) {
        res.status(403).json({ error: 'Không có quyền truy cập ghi chú này' });
        return;
      }
      const { yjsStateBase64: _omit, ...safeNote } = note;
      res.json({ note: safeNote, access });
    })
  );

  router.post(
    '/notes',
    requireAuth,
    asyncRoute(async (req, res) => {
      const parsed = CreateNoteSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu ghi chú không hợp lệ' });
        return;
      }

      const data = parsed.data;
      if (!(await repo.getWorkspaceMember(data.workspaceId, req.user!.sub))) {
        res.status(403).json({ error: 'Không có quyền tạo ghi chú trong Workspace này' });
        return;
      }

      const note = await repo.createNote({
        ...data,
        authorId: req.user!.sub,
      });
      await syncNoteIndexes(note);
      res.status(201).json({ note });
    })
  );

  // Metadata-only PATCH (Single Source of Truth: content goes through PUT /content or WS Yjs)
  router.patch(
    '/notes/:noteId',
    requireAuth,
    asyncRoute(async (req, res) => {
      const note = await repo.findNoteById(String(req.params.noteId));
      if (!note) {
        res.status(404).json({ error: 'Không tìm thấy ghi chú' });
        return;
      }
      const access = await getNoteAccess(repo, req.user!.sub, note);
      if (access !== 'owner_or_member' && access !== 'edit') {
        res.status(403).json({ error: 'Không có quyền sửa ghi chú này' });
        return;
      }

      const parsed = UpdateNoteMetadataSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Metadata không hợp lệ' });
        return;
      }

      const updated = await repo.updateNoteMetadata(note.id, parsed.data);
      if (updated) scheduleBackgroundIndex(updated);
      res.json({ note: updated });
    })
  );

  // Content save endpoint (creates version snapshot + updates Yjs/blocks + rebuilds links)
  router.put(
    '/notes/:noteId/content',
    requireAuth,
    asyncRoute(async (req, res) => {
      const note = await repo.findNoteById(String(req.params.noteId));
      if (!note) {
        res.status(404).json({ error: 'Không tìm thấy ghi chú' });
        return;
      }
      const access = await getNoteAccess(repo, req.user!.sub, note);
      if (access !== 'owner_or_member' && access !== 'edit') {
        res.status(403).json({ error: 'Không có quyền sửa nội dung ghi chú này' });
        return;
      }

      if (!note.isEncrypted) {
        const hasBlocks = Array.isArray(req.body?.blocks);
        const hasYjs = typeof req.body?.yjsStateBase64 === 'string';
        if (!hasBlocks && !hasYjs) {
          res.status(400).json({ error: 'Thiếu blocks hoặc yjsStateBase64' });
          return;
        }
      }

      const updated = await repo.saveNoteContent(note.id, req.user!.sub, {
        title: typeof req.body?.title === 'string' ? req.body.title : undefined,
        blocks: Array.isArray(req.body?.blocks) ? (req.body.blocks as NoteBlock[]) : undefined,
        yjsStateBase64:
          typeof req.body?.yjsStateBase64 === 'string' ? req.body.yjsStateBase64 : undefined,
        encryptedPayload:
          typeof req.body?.encryptedPayload === 'string' ? req.body.encryptedPayload : null,
      });

      if (updated) scheduleBackgroundIndex(updated);
      res.json({ note: updated });
    })
  );

  router.delete(
    '/notes/:noteId',
    requireAuth,
    asyncRoute(async (req, res) => {
      const note = await repo.findNoteById(String(req.params.noteId));
      if (!note) {
        res.status(404).json({ error: 'Không tìm thấy ghi chú' });
        return;
      }
      if (!(await repo.getWorkspaceMember(note.workspaceId, req.user!.sub))) {
        res.status(403).json({ error: 'Không có quyền xóa ghi chú này' });
        return;
      }

      const permanent = req.query.permanent === 'true';
      const result = await repo.deleteNote(note.id, permanent);
      await meili.removeNote(note.id);
      if (!permanent) {
        await repo.replaceNoteEmbeddings(note.id, []);
      }
      if (permanent) {
        await repo.addAuditLog({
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
      res.json({ ok: true, note: result.note });
    })
  );

  // ==========================================
  // VERSION HISTORY
  // ==========================================
  router.get(
    '/notes/:noteId/versions',
    requireAuth,
    asyncRoute(async (req, res) => {
      const note = await repo.findNoteById(String(req.params.noteId));
      if (!note) {
        res.status(404).json({ error: 'Không tìm thấy ghi chú' });
        return;
      }
      const access = await getNoteAccess(repo, req.user!.sub, note);
      if (!access) {
        res.status(403).json({ error: 'Không có quyền xem lịch sử phiên bản của ghi chú này' });
        return;
      }
      const versions = await repo.listNoteVersions(note.id);
      res.json({ versions });
    })
  );

  router.post(
    '/notes/:noteId/versions/:versionId/restore',
    requireAuth,
    asyncRoute(async (req, res) => {
      const note = await repo.findNoteById(String(req.params.noteId));
      if (!note) {
        res.status(404).json({ error: 'Không tìm thấy ghi chú' });
        return;
      }
      const access = await getNoteAccess(repo, req.user!.sub, note);
      if (access !== 'owner_or_member' && access !== 'edit') {
        res.status(403).json({ error: 'Không có quyền khôi phục phiên bản ghi chú này' });
        return;
      }
      if (note.isEncrypted) {
        res.status(400).json({ error: 'Không hỗ trợ khôi phục phiên bản server-side cho ghi chú E2EE' });
        return;
      }

      const restored = await repo.restoreNoteVersion(
        note.id,
        String(req.params.versionId),
        req.user!.sub
      );
      if (!restored) {
        res.status(404).json({ error: 'Không tìm thấy phiên bản cần khôi phục' });
        return;
      }

      await syncNoteIndexes(restored);
      await repo.addAuditLog({
        workspaceId: note.workspaceId,
        actorId: req.user!.sub,
        action: 'NOTE_VERSION_RESTORE',
        targetType: 'note',
        targetId: note.id,
        ipAddress: getClientIp(req),
      });

      res.json({ note: restored });
    })
  );

  // ==========================================
  // OFFLINE METADATA DELTA SYNC (Idempotent + Conflict Safe)
  // ==========================================
  router.post(
    '/sync/metadata',
    requireAuth,
    asyncRoute(async (req, res) => {
      const parsed = SyncMetadataBatchSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Sync payload không hợp lệ' });
        return;
      }

      const { workspaceId, mutations } = parsed.data;
      if (!(await repo.getWorkspaceMember(workspaceId, req.user!.sub))) {
        res.status(403).json({ error: 'Không có quyền đồng bộ Workspace này' });
        return;
      }

      const result = await repo.applyMetadataSyncBatch({
        workspaceId,
        actorId: req.user!.sub,
        mutations,
      });

      res.json({
        ...result,
        serverTime: new Date().toISOString(),
      });
    })
  );

  // ==========================================
  // BACKLINKS & KNOWLEDGE GRAPH VIEW
  // ==========================================
  router.get(
    '/notes/:noteId/backlinks',
    requireAuth,
    asyncRoute(async (req, res) => {
      const target = await repo.findNoteById(String(req.params.noteId));
      if (!target) {
        res.status(404).json({ error: 'Không tìm thấy ghi chú' });
        return;
      }
      // Strict isolation: only full workspace members can inspect backlinks (prevents secret note leak to external shared viewers)
      if (!(await repo.getWorkspaceMember(target.workspaceId, req.user!.sub))) {
        res.status(403).json({ error: 'Không có quyền truy cập backlinks của ghi chú này' });
        return;
      }

      const linkedMentions = await repo.getBacklinks(target.id, target.workspaceId);
      res.json({ linkedMentions });
    })
  );

  router.get(
    '/workspaces/:workspaceId/graph',
    requireAuth,
    asyncRoute(async (req, res) => {
      const workspaceId = String(req.params.workspaceId);
      if (!(await repo.getWorkspaceMember(workspaceId, req.user!.sub))) {
        res.status(403).json({ error: 'Không có quyền xem Graph của Workspace này' });
        return;
      }

      const centerNoteId =
        typeof req.query.centerNoteId === 'string' ? req.query.centerNoteId : null;
      const graph = await repo.getWorkspaceGraph(workspaceId, centerNoteId);
      res.json(graph);
    })
  );

  // ==========================================
  // HYBRID SEARCH (MEILISEARCH + PGVECTOR + VIETNAMESE) & SHARING
  // ==========================================
  router.get(
    '/search',
    heavyLimiter,
    requireAuth,
    asyncRoute(async (req, res) => {
      const workspaceId = String(req.query.workspaceId || '');
      const q = String(req.query.q || '');
      const tag = String(req.query.tag || '');
      const rawMode = String(req.query.mode || 'hybrid').toLowerCase();
      const mode =
        rawMode === 'fulltext' || rawMode === 'semantic' || rawMode === 'hybrid'
          ? rawMode
          : 'hybrid';

      if (!workspaceId || !(await repo.getWorkspaceMember(workspaceId, req.user!.sub))) {
        res.status(403).json({ error: 'Không có quyền tìm kiếm Workspace này' });
        return;
      }

      const { results, engine } = await hybridSearchNotes(repo, meili, embedSingleText, {
        workspaceId,
        q,
        tag,
        mode,
      });
      res.json({ results, mode, engine });
    })
  );

  // ==========================================
  // AI COPILOT (RAG SSE + TRANSFORM + SUGGESTIONS + REINDEX)
  // ==========================================
  router.post(
    '/workspaces/:workspaceId/reindex',
    heavyLimiter,
    requireAuth,
    asyncRoute(async (req, res) => {
      const workspaceId = String(req.params.workspaceId);
      if (!(await repo.getWorkspaceMember(workspaceId, req.user!.sub))) {
        res.status(403).json({ error: 'Không có quyền đánh chỉ mục Workspace này' });
        return;
      }
      const { notes } = await repo.getWorkspaceData(workspaceId);
      let indexedCount = 0;
      for (const note of notes) {
        if (!note.deletedAt && !note.isEncrypted) {
          await syncNoteIndexes(note);
          indexedCount++;
        }
      }
      res.json({ ok: true, indexedCount });
    })
  );

  router.post(
    '/ai/ask',
    aiLimiter,
    requireAuth,
    asyncRoute(async (req, res) => {
      const parsed = AiAskSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Yêu cầu AI không hợp lệ' });
        return;
      }

      const { workspaceId, question, history, topK = 5 } = parsed.data;
      if (!(await repo.getWorkspaceMember(workspaceId, req.user!.sub))) {
        res.status(403).json({ error: 'Không có quyền hỏi đáp AI trên Workspace này' });
        return;
      }

      const quota = await repo.getUsageQuota(workspaceId);
      if (quota && quota.aiTokensUsed >= quota.aiTokensLimit) {
        res.status(429).json({ error: 'Workspace đã đạt hạn mức AI tokens trong chu kỳ hiện tại' });
        return;
      }

      const queryVec = await embedSingleText(question);
      let sources = await repo.searchNoteEmbeddings({
        workspaceId,
        queryEmbedding: queryVec,
        topK,
      });

      // Lazy warm-up indexing if workspace notes haven't been embedded yet
      if (sources.length === 0) {
        const { notes } = await repo.getWorkspaceData(workspaceId);
        const indexable = notes.filter((n) => !n.deletedAt && !n.isEncrypted);
        for (const n of indexable) {
          await indexNoteEmbeddings(repo, n);
        }
        if (indexable.length > 0) {
          sources = await repo.searchNoteEmbeddings({
            workspaceId,
            queryEmbedding: queryVec,
            topK,
          });
        }
      }

      res.setTimeout?.(90_000);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const sendSse = (event: string, data: unknown) => {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      sendSse('sources', sources);

      const completion = await streamRagAnswer({
        question,
        sources,
        history,
        onToken: (text) => sendSse('token', { text }),
      });

      const totalTokens = completion.promptTokens + completion.completionTokens;
      const updatedQuota = await repo.consumeAiQuota(workspaceId, totalTokens);

      await repo.addAuditLog({
        workspaceId,
        actorId: req.user!.sub,
        action: 'AI_RAG_ASK',
        targetType: 'workspace',
        targetId: workspaceId,
        ipAddress: getClientIp(req),
      });

      sendSse('done', {
        usage: {
          promptTokens: completion.promptTokens,
          completionTokens: completion.completionTokens,
          totalTokens,
        },
        quota: updatedQuota,
        provider: completion.provider,
      });
      res.end();
    })
  );

  router.post(
    '/ai/transform',
    aiLimiter,
    requireAuth,
    asyncRoute(async (req, res) => {
      const parsed = AiTransformSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Yêu cầu AI Transform không hợp lệ' });
        return;
      }

      const { workspaceId, noteId, text, action } = parsed.data;
      if (!(await repo.getWorkspaceMember(workspaceId, req.user!.sub))) {
        res.status(403).json({ error: 'Không có quyền sử dụng AI trong Workspace này' });
        return;
      }

      const quota = await repo.getUsageQuota(workspaceId);
      if (quota && quota.aiTokensUsed >= quota.aiTokensLimit) {
        res.status(429).json({ error: 'Workspace đã đạt hạn mức AI tokens' });
        return;
      }

      let sourceTitle = 'Đoạn văn bản';
      let sourceText = text?.trim() ?? '';
      let existingTags: string[] = [];

      if (noteId) {
        const note = await repo.findNoteById(noteId);
        if (!note || note.workspaceId !== workspaceId) {
          res.status(404).json({ error: 'Không tìm thấy ghi chú trong Workspace này' });
          return;
        }
        if (note.isEncrypted) {
          res.status(400).json({ error: 'Ghi chú E2EE Zero-Knowledge không được gửi sang Trợ lý AI' });
          return;
        }
        sourceTitle = note.title;
        sourceText = sourceText || note.plainText;
        existingTags = note.tags;
      }

      const transformed = await runAiTransform({
        action,
        title: sourceTitle,
        text: sourceText,
        existingTags,
      });

      const updatedQuota = await repo.consumeAiQuota(workspaceId, transformed.tokensUsed);
      await repo.addAuditLog({
        workspaceId,
        actorId: req.user!.sub,
        action: `AI_TRANSFORM_${action.toUpperCase()}`,
        targetType: noteId ? 'note' : 'workspace',
        targetId: noteId ?? workspaceId,
        ipAddress: getClientIp(req),
      });

      res.json({
        result: transformed.result,
        suggestedTags: transformed.suggestedTags ?? [],
        actionItems: transformed.actionItems ?? [],
        tokensUsed: transformed.tokensUsed,
        quota: updatedQuota,
        provider: transformed.provider,
      });
    })
  );

  router.get(
    '/notes/:noteId/suggestions',
    requireAuth,
    asyncRoute(async (req, res) => {
      const note = await repo.findNoteById(String(req.params.noteId));
      if (!note) {
        res.status(404).json({ error: 'Không tìm thấy ghi chú' });
        return;
      }
      if (!(await repo.getWorkspaceMember(note.workspaceId, req.user!.sub))) {
        res.status(403).json({ error: 'Không có quyền xem gợi ý cho ghi chú này' });
        return;
      }
      if (note.isEncrypted) {
        res.json({ suggestedTags: [], relatedNotes: [] });
        return;
      }

      const suggestedTags = extractSuggestedTagsFromText(
        `${note.title}\n${note.plainText}`,
        note.tags
      );
      const queryVec = await embedSingleText(`${note.title}\n${note.plainText}`);
      const hits = await repo.searchNoteEmbeddings({
        workspaceId: note.workspaceId,
        queryEmbedding: queryVec,
        topK: 5,
        excludeNoteId: note.id,
      });

      const seen = new Set<string>();
      const relatedNotes: { noteId: string; title: string; score: number }[] = [];
      for (const h of hits) {
        if (seen.has(h.noteId)) continue;
        seen.add(h.noteId);
        relatedNotes.push({ noteId: h.noteId, title: h.title, score: h.score });
      }

      res.json({ suggestedTags, relatedNotes });
    })
  );

  // ==========================================
  // IMPORT (OBSIDIAN / MARKDOWN) & EXPORT (MD / SAFE HTML / PDF ANTI-SSRF)
  // ==========================================
  router.post(
    '/workspaces/:workspaceId/import/markdown',
    heavyLimiter,
    requireAuth,
    asyncRoute(async (req, res) => {
      const workspaceId = String(req.params.workspaceId);
      if (!(await repo.getWorkspaceMember(workspaceId, req.user!.sub))) {
        res.status(403).json({ error: 'Không có quyền nhập dữ liệu vào Workspace này' });
        return;
      }

      const parsed = ImportMarkdownSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu nhập không hợp lệ' });
        return;
      }

      const importedNotes: NoteDTO[] = [];
      for (const file of parsed.data.files) {
        const md = parseObsidianMarkdown(file.fileName, file.content);
        const created = await repo.createNote({
          workspaceId,
          folderId: parsed.data.folderId ?? null,
          authorId: req.user!.sub,
          title: md.title,
          blocks: md.blocks,
          tags: md.tags,
        });
        importedNotes.push(created);
      }

      // Second pass: rebuild [[WikiLink]] edges now that all imported titles exist, and index into pgvector/Meili
      for (const note of importedNotes) {
        const refreshed = await repo.updateNoteMetadata(note.id, { title: note.title });
        if (refreshed) await syncNoteIndexes(refreshed);
      }

      await repo.addAuditLog({
        workspaceId,
        actorId: req.user!.sub,
        action: 'WORKSPACE_IMPORT_MARKDOWN',
        targetType: 'workspace',
        targetId: workspaceId,
        ipAddress: getClientIp(req),
      });

      res.status(201).json({
        importedCount: importedNotes.length,
        notes: importedNotes,
      });
    })
  );

  router.get(
    '/notes/:noteId/export',
    heavyLimiter,
    requireAuth,
    asyncRoute(async (req, res) => {
      const note = await repo.findNoteById(String(req.params.noteId));
      if (!note) {
        res.status(404).json({ error: 'Không tìm thấy ghi chú' });
        return;
      }
      const access = await getNoteAccess(repo, req.user!.sub, note);
      if (!access) {
        res.status(403).json({ error: 'Không có quyền xuất ghi chú này' });
        return;
      }
      if (note.isEncrypted) {
        res.status(400).json({ error: 'Không thể xuất từ server đối với ghi chú mã hóa E2EE' });
        return;
      }

      const format = String(req.query.format || 'markdown').toLowerCase();
      const safeFileBase = sanitizeFileName(note.title || 'note').replace(/\s+/g, '_');

      await repo.addAuditLog({
        workspaceId: note.workspaceId,
        actorId: req.user!.sub,
        action: `NOTE_EXPORT_${format.toUpperCase()}`,
        targetType: 'note',
        targetId: note.id,
        ipAddress: getClientIp(req),
      });

      if (format === 'html' || format === 'pdf-html') {
        const html = renderSafeNoteHtml(note, { printMode: format === 'pdf-html' });
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; script-src 'none'; frame-src 'none'; connect-src 'none';"
        );
        res.setHeader('Content-Disposition', `inline; filename="${safeFileBase}.html"`);
        res.send(html);
        return;
      }

      const md = blocksToMarkdown(note.title, note.blocks);
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFileBase}.md"`);
      res.send(md);
    })
  );

  router.get(
    '/notes/:noteId/shares',
    requireAuth,
    asyncRoute(async (req, res) => {
      const note = await repo.findNoteById(String(req.params.noteId));
      if (!note) {
        res.status(404).json({ error: 'Không tìm thấy ghi chú' });
        return;
      }
      if (!(await repo.getWorkspaceMember(note.workspaceId, req.user!.sub))) {
        res.status(403).json({ error: 'Không có quyền xem danh sách chia sẻ' });
        return;
      }
      const shares = await repo.listNoteShares(note.id);
      res.json({ shares });
    })
  );

  router.post(
    '/notes/:noteId/share',
    requireAuth,
    asyncRoute(async (req, res) => {
      const note = await repo.findNoteById(String(req.params.noteId));
      if (!note) {
        res.status(404).json({ error: 'Không tìm thấy ghi chú' });
        return;
      }
      if (!(await repo.getWorkspaceMember(note.workspaceId, req.user!.sub))) {
        res.status(403).json({ error: 'Không có quyền chia sẻ ghi chú này' });
        return;
      }

      const parsed = ShareNoteSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu chia sẻ không hợp lệ' });
        return;
      }

      // Direct user share mode
      if (parsed.data.sharedWithEmail) {
        const recipient = await repo.findUserByEmail(parsed.data.sharedWithEmail.trim().toLowerCase());
        if (!recipient) {
          res.status(404).json({ error: 'Không tìm thấy tài khoản người nhận' });
          return;
        }
        const share = await repo.upsertUserNoteShare({
          noteId: note.id,
          sharedWithUserId: recipient.id,
          permission: parsed.data.permission ?? 'VIEW',
          expiresAt: parsed.data.expiresAt ?? null,
        });
        await repo.addAuditLog({
          workspaceId: note.workspaceId,
          actorId: req.user!.sub,
          action: 'SHARE_USER_UPSERT',
          targetType: 'note',
          targetId: note.id,
          ipAddress: getClientIp(req),
        });
        res.status(201).json({ share });
        return;
      }

      // Public link share mode
      if (note.isEncrypted) {
        res.status(400).json({ error: 'Không thể chia sẻ công khai ghi chú đang mã hóa E2EE' });
        return;
      }

      const enabled = parsed.data.enabled !== false;
      const result = await repo.setPublicShare(note.id, enabled, parsed.data.expiresAt ?? null);

      await repo.addAuditLog({
        workspaceId: note.workspaceId,
        actorId: req.user!.sub,
        action: enabled ? 'SHARE_PUBLIC_ENABLE' : 'SHARE_PUBLIC_DISABLE',
        targetType: 'note',
        targetId: note.id,
        ipAddress: getClientIp(req),
      });

      res.json(result);
    })
  );

  router.delete(
    '/notes/:noteId/shares/:shareId',
    requireAuth,
    asyncRoute(async (req, res) => {
      const note = await repo.findNoteById(String(req.params.noteId));
      if (!note) {
        res.status(404).json({ error: 'Không tìm thấy ghi chú' });
        return;
      }
      if (!(await repo.getWorkspaceMember(note.workspaceId, req.user!.sub))) {
        res.status(403).json({ error: 'Không có quyền thu hồi chia sẻ' });
        return;
      }
      const deleted = await repo.deleteNoteShare(note.id, String(req.params.shareId));
      if (!deleted) {
        res.status(404).json({ error: 'Không tìm thấy bản ghi chia sẻ' });
        return;
      }
      await repo.addAuditLog({
        workspaceId: note.workspaceId,
        actorId: req.user!.sub,
        action: 'SHARE_REVOKE',
        targetType: 'note',
        targetId: note.id,
        ipAddress: getClientIp(req),
      });
      res.json({ ok: true });
    })
  );

  // ==========================================
  // ATTACHMENTS (PRESIGNED UPLOAD, QUOTA & ORPHAN CLEANUP)
  // ==========================================
  router.post(
    '/attachments/presigned-url',
    requireAuth,
    asyncRoute(async (req, res) => {
      const parsed = RequestAttachmentUploadSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Thông tin tệp không hợp lệ' });
        return;
      }

      const { noteId, fileName, mimeType, fileSize } = parsed.data;
      if (!isAllowedAttachmentMimeType(mimeType)) {
        res.status(400).json({
          error: `Định dạng tệp "${mimeType}" bị chặn vì lý do an toàn (chỉ cho phép ảnh tĩnh, PDF, text, audio/video).`,
        });
        return;
      }

      const note = await repo.findNoteById(noteId);
      if (!note) {
        res.status(404).json({ error: 'Không tìm thấy ghi chú' });
        return;
      }
      const access = await getNoteAccess(repo, req.user!.sub, note);
      if (access !== 'owner_or_member' && access !== 'edit') {
        res.status(403).json({ error: 'Không có quyền đính kèm tệp vào ghi chú này' });
        return;
      }

      const quota = await repo.getUsageQuota(note.workspaceId);
      if (quota && quota.storageBytesUsed + fileSize > quota.storageLimit) {
        res.status(413).json({ error: 'Đã vượt quá hạn mức dung lượng lưu trữ của Workspace' });
        return;
      }

      const attachmentId = crypto.randomUUID();
      const safeName = sanitizeFileName(fileName);
      const storageKey = `workspaces/${note.workspaceId}/notes/${note.id}/${attachmentId}_${safeName}`;
      const attachment = await repo.createAttachment({
        id: attachmentId,
        noteId: note.id,
        fileName: safeName,
        mimeType: mimeType.trim().toLowerCase(),
        fileSize,
        storageKey,
      });

      const exp = Date.now() + 10 * 60_000;
      const sig = signAttachmentUploadToken(attachmentId, exp);
      const baseUrl = resolvePublicApiBase(req);
      const uploadUrl = `${baseUrl}/api/v1/attachments/${attachmentId}/upload?exp=${exp}&sig=${sig}`;

      res.status(201).json({
        attachment,
        attachmentId,
        storageKey,
        uploadUrl,
        expiresAt: new Date(exp).toISOString(),
      });
    })
  );

  router.put(
    '/attachments/:attachmentId/upload',
    express.raw({ type: () => true, limit: '26mb' }),
    asyncRoute(async (req, res) => {
      const attachmentId = String(req.params.attachmentId);
      const exp = Number(req.query.exp);
      const sig = String(req.query.sig || '');
      if (!verifyAttachmentUploadToken(attachmentId, exp, sig)) {
        res.status(403).json({ error: 'Liên kết tải lên không hợp lệ hoặc đã hết hạn' });
        return;
      }

      const attachment = await repo.findAttachmentById(attachmentId);
      if (!attachment || attachment.status !== 'PENDING') {
        res.status(404).json({ error: 'Không tìm thấy yêu cầu tải tệp hợp lệ' });
        return;
      }

      const body = Buffer.isBuffer(req.body)
        ? req.body
        : typeof req.body === 'string'
          ? Buffer.from(req.body)
          : Buffer.alloc(0);
      if (body.length === 0 || body.length > attachment.fileSize) {
        res.status(400).json({ error: 'Kích thước dữ liệu tải lên không khớp với khai báo' });
        return;
      }
      if (!verifyAttachmentMagicBytes(body, attachment.mimeType)) {
        res.status(400).json({
          error: 'Nội dung nhị phân (Magic Bytes) không khớp định dạng tệp khai báo — đã chặn tải lên!',
        });
        return;
      }

      await fs.mkdir(UPLOADS_DIR, { recursive: true });
      await fs.writeFile(getLocalAttachmentPath(attachmentId), body);
      if (body.length <= MAX_DB_ATTACHMENT_BACKUP_BYTES) {
        await repo.saveAttachmentData(attachmentId, body).catch(() => {});
      }
      res.status(200).json({ ok: true, bytesWritten: body.length });
    })
  );

  router.post(
    '/attachments/:attachmentId/confirm',
    requireAuth,
    asyncRoute(async (req, res) => {
      const attachment = await repo.findAttachmentById(String(req.params.attachmentId));
      if (!attachment) {
        res.status(404).json({ error: 'Không tìm thấy tệp đính kèm' });
        return;
      }
      const note = await repo.findNoteById(attachment.noteId);
      if (!note) {
        res.status(404).json({ error: 'Không tìm thấy ghi chú liên quan' });
        return;
      }
      const access = await getNoteAccess(repo, req.user!.sub, note);
      if (access !== 'owner_or_member' && access !== 'edit') {
        res.status(403).json({ error: 'Không có quyền xác nhận tệp đính kèm này' });
        return;
      }

      const updated = await repo.updateAttachmentStatus(attachment.id, 'ACTIVE', note.workspaceId);
      await repo.addAuditLog({
        workspaceId: note.workspaceId,
        actorId: req.user!.sub,
        action: 'ATTACHMENT_CONFIRM',
        targetType: 'attachment',
        targetId: attachment.id,
        ipAddress: getClientIp(req),
      });
      const dlExp = Date.now() + ATTACHMENT_SIGNED_URL_TTL_MS;
      const dlSig = signAttachmentDownloadToken(attachment.id, dlExp);
      const baseUrl = resolvePublicApiBase(req);
      const downloadUrl = `${baseUrl}/api/v1/attachments/${attachment.id}/download?exp=${dlExp}&sig=${dlSig}`;
      res.json({
        attachment: updated,
        downloadUrl,
        expiresAt: new Date(dlExp).toISOString(),
      });
    })
  );

  router.get(
    '/attachments/:attachmentId/signed-url',
    requireAuth,
    asyncRoute(async (req, res) => {
      const attachment = await repo.findAttachmentById(String(req.params.attachmentId));
      if (!attachment || attachment.status !== 'ACTIVE') {
        res.status(404).json({ error: 'Không tìm thấy tệp đính kèm' });
        return;
      }
      const note = await repo.findNoteById(attachment.noteId);
      if (!note) {
        res.status(404).json({ error: 'Không tìm thấy ghi chú liên quan' });
        return;
      }
      const access = await getNoteAccess(repo, req.user!.sub, note);
      if (!access) {
        res.status(403).json({ error: 'Không có quyền lấy liên kết tải tệp đính kèm này' });
        return;
      }
      const dlExp = Date.now() + ATTACHMENT_SIGNED_URL_TTL_MS;
      const dlSig = signAttachmentDownloadToken(attachment.id, dlExp);
      const baseUrl = resolvePublicApiBase(req);
      const downloadUrl = `${baseUrl}/api/v1/attachments/${attachment.id}/download?exp=${dlExp}&sig=${dlSig}`;
      res.json({
        attachmentId: attachment.id,
        downloadUrl,
        expiresAt: new Date(dlExp).toISOString(),
      });
    })
  );

  router.get(
    '/notes/:noteId/attachments',
    requireAuth,
    asyncRoute(async (req, res) => {
      const note = await repo.findNoteById(String(req.params.noteId));
      if (!note) {
        res.status(404).json({ error: 'Không tìm thấy ghi chú' });
        return;
      }
      const access = await getNoteAccess(repo, req.user!.sub, note);
      if (!access) {
        res.status(403).json({ error: 'Không có quyền xem tệp đính kèm' });
        return;
      }
      const attachments = await repo.listNoteAttachments(note.id);
      res.json({ attachments });
    })
  );

  router.get(
    '/attachments/:attachmentId/download',
    asyncRoute(async (req, res) => {
      const attachmentId = String(req.params.attachmentId);
      const attachment = await repo.findAttachmentById(attachmentId);
      if (!attachment || attachment.status !== 'ACTIVE') {
        res.status(404).json({ error: 'Không tìm thấy tệp đính kèm' });
        return;
      }

      const exp = Number(req.query.exp);
      const sig = String(req.query.sig || '');
      const hasValidSignedUrl = Boolean(sig && verifyAttachmentDownloadToken(attachmentId, exp, sig));

      if (!hasValidSignedUrl) {
        const authHeader = req.headers.authorization;
        const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
        const user = token ? verifyAccessToken(token) : null;
        if (!user) {
          res.status(401).json({ error: 'Yêu cầu xác thực hoặc liên kết tải có chữ ký hợp lệ' });
          return;
        }
        const note = await repo.findNoteById(attachment.noteId);
        if (!note) {
          res.status(404).json({ error: 'Không tìm thấy ghi chú liên quan' });
          return;
        }
        const access = await getNoteAccess(repo, user.sub, note);
        if (!access) {
          res.status(403).json({ error: 'Không có quyền tải tệp đính kèm này' });
          return;
        }
      }

      try {
        let data: Buffer | null = null;
        try {
          data = await fs.readFile(getLocalAttachmentPath(attachment.id));
        } catch {
          // Ephemeral disk fallback (e.g. Render Free / Cloud Run restart)
          data = await repo.getAttachmentData(attachment.id);
        }
        if (!data) {
          res.status(404).json({ error: 'Dữ liệu tệp không tồn tại trên bộ nhớ lưu trữ' });
          return;
        }
        const isInlineImage = attachment.mimeType.startsWith('image/');
        res.setHeader('Content-Type', attachment.mimeType);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, max-age=300');
        res.setHeader(
          'Content-Disposition',
          `${isInlineImage ? 'inline' : 'attachment'}; filename="${attachment.fileName}"`
        );
        res.send(data);
      } catch {
        res.status(404).json({ error: 'Dữ liệu tệp không tồn tại trên bộ nhớ lưu trữ' });
      }
    })
  );

  router.delete(
    '/attachments/:attachmentId',
    requireAuth,
    asyncRoute(async (req, res) => {
      const attachment = await repo.findAttachmentById(String(req.params.attachmentId));
      if (!attachment) {
        res.status(404).json({ error: 'Không tìm thấy tệp đính kèm' });
        return;
      }
      const note = await repo.findNoteById(attachment.noteId);
      if (!note) {
        res.status(404).json({ error: 'Không tìm thấy ghi chú liên quan' });
        return;
      }
      const access = await getNoteAccess(repo, req.user!.sub, note);
      if (access !== 'owner_or_member' && access !== 'edit') {
        res.status(403).json({ error: 'Không có quyền xóa tệp đính kèm này' });
        return;
      }

      await repo.deleteAttachment(attachment.id, note.workspaceId);
      await fs.unlink(getLocalAttachmentPath(attachment.id)).catch(() => {});
      await repo.addAuditLog({
        workspaceId: note.workspaceId,
        actorId: req.user!.sub,
        action: 'ATTACHMENT_DELETE',
        targetType: 'attachment',
        targetId: attachment.id,
        ipAddress: getClientIp(req),
      });
      res.json({ ok: true });
    })
  );

  router.post(
    '/workspaces/:workspaceId/attachments/cleanup',
    requireAuth,
    asyncRoute(async (req, res) => {
      const workspaceId = String(req.params.workspaceId);
      const member = await repo.getWorkspaceMember(workspaceId, req.user!.sub);
      if (!member || !canManageWorkspace(member.role)) {
        res.status(403).json({ error: 'Chỉ OWNER hoặc ADMIN mới được dọn tệp mồ côi' });
        return;
      }

      const olderThanMinutes =
        typeof req.body?.olderThanMinutes === 'number' && req.body.olderThanMinutes >= 0
          ? req.body.olderThanMinutes
          : 7 * 24 * 60;
      const cutoffIso = new Date(Date.now() - olderThanMinutes * 60_000).toISOString();
      const result = await repo.cleanupStaleAttachments(workspaceId, cutoffIso);

      await repo.addAuditLog({
        workspaceId,
        actorId: req.user!.sub,
        action: 'ATTACHMENT_ORPHAN_CLEANUP',
        targetType: 'workspace',
        targetId: workspaceId,
        ipAddress: getClientIp(req),
      });

      res.json({
        ok: true,
        deletedCount: result.deletedCount,
        freedBytes: result.freedBytes,
      });
    })
  );

  // ==========================================
  // SECURITY AUDIT LOGS & QUOTA
  // ==========================================
  router.get(
    '/workspaces/:workspaceId/security',
    requireAuth,
    asyncRoute(async (req, res) => {
      const workspaceId = String(req.params.workspaceId);
      if (!(await repo.getWorkspaceMember(workspaceId, req.user!.sub))) {
        res.status(403).json({ error: 'Không có quyền xem nhật ký bảo mật' });
        return;
      }

      const [quota, auditLogs] = await Promise.all([
        repo.getUsageQuota(workspaceId),
        repo.listAuditLogs(workspaceId, req.user!.sub, 25),
      ]);

      res.json({ quota, auditLogs });
    })
  );

  return router;
}
