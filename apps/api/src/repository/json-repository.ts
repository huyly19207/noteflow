import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AiSourceDTO,
  AttachmentDTO,
  AttachmentStatus,
  AuditLogDTO,
  BacklinkItemDTO,
  FolderDTO,
  GraphResponseDTO,
  MetadataMutation,
  NoteBlock,
  NoteDTO,
  NoteShareDTO,
  NoteVersionDTO,
  SharePermission,
  UsageQuotaDTO,
  WorkspaceDTO,
  WorkspaceMemberDTO,
  WorkspaceRole,
  WorkspaceType,
} from '@note/shared-types';
import {
  blocksToPlainText,
  buildBacklinkSnippet,
  extractInlineTags,
  extractWikiLinks,
} from '@note/editor-core';
import {
  createYjsDoc,
  readBlocksFromYDoc,
  uint8ArrayToBase64,
  writeBlocksToYDoc,
} from '@note/sync-engine';
import * as Y from 'yjs';
import { hashPasswordSync } from '../security.js';
import { cosineSimilarity, stripVietnameseDiacritics } from '../services/text-utils.js';
import {
  DEMO_FOLDERS_SEED,
  DEMO_NOTES_SEED,
  DEMO_PERSONAL_WS_ID,
  DEMO_TEAM_WS_ID,
  DEMO_USER_ID,
} from './seed-data.js';
import type {
  PublicNotePayload,
  RefreshTokenRecord,
  StorageRepository,
  StoredNote,
  StoredUser,
} from './types.js';

interface StoredWorkspaceMember {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
}

interface StoredNoteLink {
  sourceNoteId: string;
  targetNoteId: string;
  anchorText: string | null;
}

interface StoredNoteShare {
  id: string;
  noteId: string;
  sharedWithUserId: string | null;
  publicToken: string | null;
  permission: SharePermission;
  expiresAt: string | null;
}

interface StoredEmbeddingChunk {
  id: string;
  noteId: string;
  chunkIndex: number;
  chunkContent: string;
  embedding: number[];
}

interface DatabaseState {
  users: StoredUser[];
  workspaces: Omit<WorkspaceDTO, 'role'>[];
  members: StoredWorkspaceMember[];
  folders: FolderDTO[];
  notes: StoredNote[];
  noteLinks: StoredNoteLink[];
  noteVersions: NoteVersionDTO[];
  noteShares: StoredNoteShare[];
  noteEmbeddings: StoredEmbeddingChunk[];
  attachments: AttachmentDTO[];
  quotas: UsageQuotaDTO[];
  auditLogs: AuditLogDTO[];
  refreshTokens: RefreshTokenRecord[];
  processedMutationIds: string[];
}

function sanitizeNote(note: StoredNote): NoteDTO {
  const { yjsStateBase64: _omit, ...rest } = note;
  return rest;
}

function isExpired(iso: string | null): boolean {
  return Boolean(iso && new Date(iso).getTime() <= Date.now());
}

function makeNoteRecord(params: {
  id: string;
  workspaceId: string;
  folderId: string | null;
  authorId: string;
  title: string;
  blocks: NoteBlock[];
  tags: string[];
  isPinned?: boolean;
  isEncrypted?: boolean;
  encryptedPayload?: string | null;
}): StoredNote {
  const now = new Date().toISOString();
  const isEncrypted = Boolean(params.isEncrypted);
  const blocks = isEncrypted ? [] : params.blocks;
  const plainText = isEncrypted ? '' : blocksToPlainText(blocks);
  const inlineTags = isEncrypted ? [] : extractInlineTags(plainText);
  const mergedTags = Array.from(new Set([...params.tags, ...inlineTags]));
  const doc = createYjsDoc();
  if (!isEncrypted) {
    writeBlocksToYDoc(doc, blocks);
  }

  return {
    id: params.id,
    workspaceId: params.workspaceId,
    folderId: params.folderId,
    authorId: params.authorId,
    title: params.title,
    blocks,
    plainText,
    tags: mergedTags,
    isEncrypted,
    encryptedPayload: isEncrypted ? (params.encryptedPayload ?? null) : null,
    isPinned: params.isPinned ?? false,
    isArchived: false,
    publicToken: null,
    version: 1,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
    yjsStateBase64: isEncrypted ? null : uint8ArrayToBase64(Y.encodeStateAsUpdate(doc)),
  };
}

function rebuildNoteLinks(state: DatabaseState, note: StoredNote): void {
  state.noteLinks = state.noteLinks.filter((l) => l.sourceNoteId !== note.id);
  if (note.isEncrypted || note.deletedAt) return;

  const matches = extractWikiLinks(`${note.title}\n${note.plainText}`);
  const workspaceNotes = state.notes.filter(
    (n) => n.workspaceId === note.workspaceId && !n.deletedAt && n.id !== note.id
  );

  for (const match of matches) {
    const target = workspaceNotes.find(
      (n) => n.title.trim().toLowerCase() === match.targetTitle.toLowerCase()
    );
    if (target) {
      state.noteLinks.push({
        sourceNoteId: note.id,
        targetNoteId: target.id,
        anchorText: match.alias ?? match.targetTitle,
      });
    }
  }
}

function createInitialSeed(): DatabaseState {
  const now = new Date().toISOString();
  const notes = DEMO_NOTES_SEED.map((spec) => makeNoteRecord(spec));
  const folders: FolderDTO[] = DEMO_FOLDERS_SEED.map((f) => ({
    ...f,
    version: 1,
    deletedAt: null,
    updatedAt: now,
  }));

  const state: DatabaseState = {
    users: [
      {
        id: DEMO_USER_ID,
        email: 'demo@noteflow.app',
        passwordHash: hashPasswordSync('Demo@123456'),
        fullName: 'Kỹ sư Demo',
        avatarUrl: null,
        createdAt: now,
      },
    ],
    workspaces: [
      {
        id: DEMO_PERSONAL_WS_ID,
        name: 'Second Brain Cá nhân',
        type: 'PERSONAL',
        ownerId: DEMO_USER_ID,
        createdAt: now,
      },
      {
        id: DEMO_TEAM_WS_ID,
        name: 'Dự án NoteFlow Team',
        type: 'TEAM',
        ownerId: DEMO_USER_ID,
        createdAt: now,
      },
    ],
    members: [
      { workspaceId: DEMO_PERSONAL_WS_ID, userId: DEMO_USER_ID, role: 'OWNER' },
      { workspaceId: DEMO_TEAM_WS_ID, userId: DEMO_USER_ID, role: 'OWNER' },
    ],
    folders,
    notes,
    noteLinks: [],
    noteVersions: [],
    noteShares: [],
    noteEmbeddings: [],
    attachments: [],
    quotas: [
      {
        workspaceId: DEMO_PERSONAL_WS_ID,
        aiTokensUsed: 1200,
        aiTokensLimit: 100000,
        storageBytesUsed: 0,
        storageLimit: 1073741824,
        resetAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
      },
      {
        workspaceId: DEMO_TEAM_WS_ID,
        aiTokensUsed: 0,
        aiTokensLimit: 250000,
        storageBytesUsed: 0,
        storageLimit: 5368709120,
        resetAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
      },
    ],
    auditLogs: [
      {
        id: crypto.randomUUID(),
        workspaceId: DEMO_PERSONAL_WS_ID,
        actorId: DEMO_USER_ID,
        action: 'WORKSPACE_SEEDED',
        targetType: 'workspace',
        targetId: DEMO_PERSONAL_WS_ID,
        ipAddress: '127.0.0.1',
        createdAt: now,
      },
    ],
    refreshTokens: [],
    processedMutationIds: [],
  };

  for (const note of state.notes) {
    rebuildNoteLinks(state, note);
  }
  return state;
}

export class JsonStorageRepository implements StorageRepository {
  public readonly driverName = 'json' as const;
  private state: DatabaseState;
  private readonly dbPath: string | null;
  private readonly attachmentBlobs = new Map<string, Buffer>();

  constructor(options?: { dbPath?: string | null; inMemory?: boolean }) {
    if (options?.inMemory) {
      this.dbPath = null;
      this.state = createInitialSeed();
      return;
    }

    const dataDir = path.resolve(process.cwd(), 'data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    this.dbPath = options?.dbPath ?? path.join(dataDir, 'db.json');
    if (fs.existsSync(this.dbPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.dbPath, 'utf8')) as Partial<DatabaseState>;
        this.state = {
          ...createInitialSeed(),
          ...parsed,
          noteVersions: parsed.noteVersions ?? [],
          noteShares: parsed.noteShares ?? [],
          noteEmbeddings: parsed.noteEmbeddings ?? [],
          attachments: parsed.attachments ?? [],
        };
      } catch {
        this.state = createInitialSeed();
        this.persist();
      }
    } else {
      this.state = createInitialSeed();
      this.persist();
    }
  }

  private persist(): void {
    if (!this.dbPath) return;
    fs.writeFileSync(this.dbPath, JSON.stringify(this.state, null, 2), 'utf8');
  }

  async init(): Promise<void> {}
  async close(): Promise<void> {}

  // Auth & Users
  async findUserByEmail(email: string): Promise<StoredUser | null> {
    return this.state.users.find((u) => u.email === email) ?? null;
  }

  async findUserById(userId: string): Promise<StoredUser | null> {
    return this.state.users.find((u) => u.id === userId) ?? null;
  }

  async setUserTotpSecret(
    userId: string,
    totpSecret: string | null,
    options?: { totpLastStep?: number | null; totpBackupCodes?: string[] | null }
  ): Promise<void> {
    const user = this.state.users.find((u) => u.id === userId);
    if (user) {
      user.totpSecret = totpSecret;
      user.totpEnabled = Boolean(totpSecret);
      user.totpLastStep = totpSecret ? (options?.totpLastStep ?? null) : null;
      user.totpBackupCodes = totpSecret ? (options?.totpBackupCodes ?? null) : null;
      this.persist();
    }
  }

  async updateUserTotpState(
    userId: string,
    patch: { totpLastStep?: number | null; totpBackupCodes?: string[] | null }
  ): Promise<void> {
    const user = this.state.users.find((u) => u.id === userId);
    if (user) {
      if (patch.totpLastStep !== undefined) user.totpLastStep = patch.totpLastStep;
      if (patch.totpBackupCodes !== undefined) user.totpBackupCodes = patch.totpBackupCodes;
      this.persist();
    }
  }

  async createUserWithPersonalWorkspace(input: {
    email: string;
    passwordHash: string;
    fullName: string;
  }): Promise<{ user: StoredUser; workspaceId: string }> {
    const now = new Date().toISOString();
    const userId = crypto.randomUUID();
    const workspaceId = crypto.randomUUID();
    const user: StoredUser = {
      id: userId,
      email: input.email,
      passwordHash: input.passwordHash,
      fullName: input.fullName,
      avatarUrl: null,
      createdAt: now,
    };
    this.state.users.push(user);
    this.state.workspaces.push({
      id: workspaceId,
      name: `Second Brain của ${user.fullName}`,
      type: 'PERSONAL',
      ownerId: userId,
      createdAt: now,
    });
    this.state.members.push({ workspaceId, userId, role: 'OWNER' });
    this.state.quotas.push({
      workspaceId,
      aiTokensUsed: 0,
      aiTokensLimit: 100000,
      storageBytesUsed: 0,
      storageLimit: 1073741824,
      resetAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
    });
    this.persist();
    return { user, workspaceId };
  }

  async createRefreshToken(record: RefreshTokenRecord): Promise<void> {
    this.state.refreshTokens.push({ ...record });
    this.persist();
  }

  async findRefreshToken(jti: string): Promise<RefreshTokenRecord | null> {
    return this.state.refreshTokens.find((t) => t.jti === jti) ?? null;
  }

  async markRefreshTokenUsed(jti: string): Promise<void> {
    const record = this.state.refreshTokens.find((t) => t.jti === jti);
    if (record) {
      record.used = true;
      this.persist();
    }
  }

  async revokeRefreshTokenFamily(familyId: string): Promise<void> {
    for (const token of this.state.refreshTokens) {
      if (token.familyId === familyId) token.revoked = true;
    }
    this.persist();
  }

  async revokeAllUserRefreshTokens(userId: string): Promise<void> {
    for (const token of this.state.refreshTokens) {
      if (token.userId === userId) token.revoked = true;
    }
    this.persist();
  }

  // Workspaces & RBAC
  async getUserWorkspaces(userId: string): Promise<WorkspaceDTO[]> {
    return this.state.members
      .filter((m) => m.userId === userId)
      .map((m) => {
        const ws = this.state.workspaces.find((w) => w.id === m.workspaceId);
        return ws ? { ...ws, role: m.role } : null;
      })
      .filter((w): w is WorkspaceDTO => w !== null);
  }

  async getWorkspaceMember(
    workspaceId: string,
    userId: string
  ): Promise<{ role: WorkspaceRole } | null> {
    const member = this.state.members.find(
      (m) => m.workspaceId === workspaceId && m.userId === userId
    );
    return member ? { role: member.role } : null;
  }

  async createWorkspace(input: {
    name: string;
    type: WorkspaceType;
    ownerId: string;
  }): Promise<WorkspaceDTO> {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const ws = {
      id,
      name: input.name,
      type: input.type,
      ownerId: input.ownerId,
      createdAt: now,
    };
    this.state.workspaces.push(ws);
    this.state.members.push({ workspaceId: id, userId: input.ownerId, role: 'OWNER' });
    this.state.quotas.push({
      workspaceId: id,
      aiTokensUsed: 0,
      aiTokensLimit: input.type === 'TEAM' ? 250000 : 100000,
      storageBytesUsed: 0,
      storageLimit: input.type === 'TEAM' ? 5368709120 : 1073741824,
      resetAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
    });
    this.persist();
    return { ...ws, role: 'OWNER' };
  }

  async listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMemberDTO[]> {
    return this.state.members
      .filter((m) => m.workspaceId === workspaceId)
      .map((m) => {
        const u = this.state.users.find((usr) => usr.id === m.userId);
        if (!u) return null;
        return {
          workspaceId: m.workspaceId,
          userId: u.id,
          email: u.email,
          fullName: u.fullName,
          avatarUrl: u.avatarUrl,
          role: m.role,
        };
      })
      .filter((item): item is WorkspaceMemberDTO => item !== null);
  }

  async upsertWorkspaceMember(input: {
    workspaceId: string;
    userId: string;
    role: WorkspaceRole;
  }): Promise<WorkspaceMemberDTO> {
    const existing = this.state.members.find(
      (m) => m.workspaceId === input.workspaceId && m.userId === input.userId
    );
    if (existing) {
      existing.role = input.role;
    } else {
      this.state.members.push({ ...input });
    }
    this.persist();
    const u = this.state.users.find((usr) => usr.id === input.userId)!;
    return {
      workspaceId: input.workspaceId,
      userId: u.id,
      email: u.email,
      fullName: u.fullName,
      avatarUrl: u.avatarUrl,
      role: input.role,
    };
  }

  async removeWorkspaceMember(workspaceId: string, userId: string): Promise<void> {
    this.state.members = this.state.members.filter(
      (m) => !(m.workspaceId === workspaceId && m.userId === userId)
    );
    this.persist();
  }

  // Folders
  async getWorkspaceData(workspaceId: string): Promise<{ folders: FolderDTO[]; notes: NoteDTO[] }> {
    const folders = this.state.folders.filter((f) => f.workspaceId === workspaceId);
    const notes = this.state.notes
      .filter((n) => n.workspaceId === workspaceId)
      .map(sanitizeNote);
    return { folders, notes };
  }

  async findFolderById(folderId: string): Promise<FolderDTO | null> {
    return this.state.folders.find((f) => f.id === folderId) ?? null;
  }

  async createFolder(input: {
    id?: string;
    workspaceId: string;
    parentId?: string | null;
    name: string;
    icon?: string | null;
    color?: string | null;
  }): Promise<FolderDTO> {
    const folder: FolderDTO = {
      id: input.id ?? crypto.randomUUID(),
      workspaceId: input.workspaceId,
      parentId: input.parentId ?? null,
      name: input.name.trim(),
      icon: input.icon ?? '📁',
      color: input.color ?? '#FBBF24',
      sortOrder: this.state.folders.filter((f) => f.workspaceId === input.workspaceId).length,
      version: 1,
      deletedAt: null,
      updatedAt: new Date().toISOString(),
    };
    this.state.folders.push(folder);
    this.persist();
    return folder;
  }

  async updateFolder(
    folderId: string,
    patch: { name?: string; color?: string | null; deletedAt?: string | null }
  ): Promise<FolderDTO | null> {
    const folder = this.state.folders.find((f) => f.id === folderId);
    if (!folder) return null;
    if (patch.name !== undefined && patch.name.trim()) folder.name = patch.name.trim();
    if (patch.color !== undefined) folder.color = patch.color;
    if (patch.deletedAt !== undefined) folder.deletedAt = patch.deletedAt;
    folder.version += 1;
    folder.updatedAt = new Date().toISOString();
    this.persist();
    return folder;
  }

  async deleteFolder(
    folderId: string,
    permanent: boolean
  ): Promise<{ ok: boolean; folder?: FolderDTO }> {
    const folder = this.state.folders.find((f) => f.id === folderId);
    if (!folder) return { ok: false };
    const now = new Date().toISOString();

    for (const note of this.state.notes) {
      if (note.folderId === folder.id) {
        note.folderId = null;
        note.updatedAt = now;
      }
    }

    if (permanent) {
      this.state.folders = this.state.folders.filter((f) => f.id !== folder.id);
      this.persist();
      return { ok: true };
    }

    folder.deletedAt = now;
    folder.updatedAt = now;
    folder.version += 1;
    this.persist();
    return { ok: true, folder };
  }

  async emptyTrashedFolders(workspaceId: string): Promise<number> {
    const trashedIds = new Set(
      this.state.folders
        .filter((f) => f.workspaceId === workspaceId && Boolean(f.deletedAt))
        .map((f) => f.id)
    );
    this.state.folders = this.state.folders.filter(
      (f) => !(f.workspaceId === workspaceId && Boolean(f.deletedAt))
    );
    const now = new Date().toISOString();
    for (const note of this.state.notes) {
      if (note.folderId && trashedIds.has(note.folderId)) {
        note.folderId = null;
        note.updatedAt = now;
      }
    }
    this.persist();
    return trashedIds.size;
  }

  // Notes
  async findNoteById(noteId: string): Promise<StoredNote | null> {
    return this.state.notes.find((n) => n.id === noteId) ?? null;
  }

  async createNote(input: {
    id?: string;
    workspaceId: string;
    folderId?: string | null;
    authorId: string;
    title: string;
    blocks?: NoteBlock[];
    tags?: string[];
    isEncrypted?: boolean;
    encryptedPayload?: string | null;
  }): Promise<NoteDTO> {
    const validFolder =
      input.folderId &&
      this.state.folders.some(
        (f) => f.id === input.folderId && f.workspaceId === input.workspaceId && !f.deletedAt
      )
        ? input.folderId
        : null;

    const note = makeNoteRecord({
      id: input.id ?? crypto.randomUUID(),
      workspaceId: input.workspaceId,
      folderId: validFolder,
      authorId: input.authorId,
      title: input.title.trim() || 'Ghi chú mới',
      blocks:
        input.blocks && input.blocks.length > 0
          ? input.blocks
          : [{ id: `blk_${Date.now()}`, type: 'paragraph', content: '' }],
      tags: input.tags ?? [],
      isEncrypted: input.isEncrypted,
      encryptedPayload: input.encryptedPayload,
    });

    this.state.notes.unshift(note);
    rebuildNoteLinks(this.state, note);
    this.persist();
    return sanitizeNote(note);
  }

  async updateNoteMetadata(
    noteId: string,
    patch: {
      title?: string;
      folderId?: string | null;
      isPinned?: boolean;
      isArchived?: boolean;
      tags?: string[];
      deletedAt?: string | null;
    }
  ): Promise<NoteDTO | null> {
    const note = this.state.notes.find((n) => n.id === noteId);
    if (!note) return null;

    if (patch.title !== undefined) note.title = patch.title;
    if (patch.folderId !== undefined) {
      const folderExists =
        patch.folderId === null ||
        this.state.folders.some(
          (f) => f.id === patch.folderId && f.workspaceId === note.workspaceId && !f.deletedAt
        );
      note.folderId = folderExists ? patch.folderId : null;
    }
    if (patch.isPinned !== undefined) note.isPinned = patch.isPinned;
    if (patch.isArchived !== undefined) note.isArchived = patch.isArchived;
    if (patch.tags !== undefined && !note.isEncrypted) {
      note.tags = Array.from(new Set(patch.tags.map((t) => t.trim().toLowerCase()).filter(Boolean)));
    }
    if (patch.deletedAt !== undefined) note.deletedAt = patch.deletedAt;

    note.version += 1;
    note.updatedAt = new Date().toISOString();
    rebuildNoteLinks(this.state, note);
    this.persist();
    return sanitizeNote(note);
  }

  private recordVersionSnapshot(note: StoredNote, editedBy: string): void {
    if (note.isEncrypted) return;
    this.state.noteVersions.unshift({
      id: crypto.randomUUID(),
      noteId: note.id,
      editedBy,
      title: note.title,
      blocks: structuredClone(note.blocks),
      createdAt: new Date().toISOString(),
    });
    const perNote = this.state.noteVersions.filter((v) => v.noteId === note.id);
    if (perNote.length > 50) {
      const dropIds = new Set(perNote.slice(50).map((v) => v.id));
      this.state.noteVersions = this.state.noteVersions.filter((v) => !dropIds.has(v.id));
    }
  }

  async saveNoteContent(
    noteId: string,
    actorId: string,
    payload: {
      title?: string;
      blocks?: NoteBlock[];
      yjsStateBase64?: string | null;
      encryptedPayload?: string | null;
    }
  ): Promise<NoteDTO | null> {
    const note = this.state.notes.find((n) => n.id === noteId);
    if (!note) return null;

    const now = new Date().toISOString();
    if (note.isEncrypted) {
      note.encryptedPayload = payload.encryptedPayload ?? null;
      note.blocks = [];
      note.plainText = '';
      note.updatedAt = now;
      note.version += 1;
      if (note.deletedAt) note.deletedAt = null;
      rebuildNoteLinks(this.state, note);
      this.persist();
      return sanitizeNote(note);
    }

    // Snapshot previous state before overwriting
    this.recordVersionSnapshot(note, actorId);

    if (payload.yjsStateBase64) {
      const doc = createYjsDoc(note.yjsStateBase64);
      Y.applyUpdate(doc, Buffer.from(payload.yjsStateBase64, 'base64'));
      note.yjsStateBase64 = uint8ArrayToBase64(Y.encodeStateAsUpdate(doc));
      note.blocks = readBlocksFromYDoc(doc);
    } else if (payload.blocks) {
      const doc = createYjsDoc(note.yjsStateBase64);
      writeBlocksToYDoc(doc, payload.blocks);
      note.yjsStateBase64 = uint8ArrayToBase64(Y.encodeStateAsUpdate(doc));
      note.blocks = payload.blocks;
    }

    if (typeof payload.title === 'string') {
      note.title = payload.title;
    }

    note.plainText = blocksToPlainText(note.blocks);
    const inlineTags = extractInlineTags(note.plainText);
    note.tags = Array.from(new Set([...note.tags, ...inlineTags]));
    note.version += 1;
    note.updatedAt = now;
    if (note.deletedAt) note.deletedAt = null;

    rebuildNoteLinks(this.state, note);
    this.persist();
    return sanitizeNote(note);
  }

  async deleteNote(noteId: string, permanent: boolean): Promise<{ ok: boolean; note?: NoteDTO }> {
    const note = this.state.notes.find((n) => n.id === noteId);
    if (!note) return { ok: false };

    if (permanent) {
      this.state.notes = this.state.notes.filter((n) => n.id !== note.id);
      this.state.noteLinks = this.state.noteLinks.filter(
        (l) => l.sourceNoteId !== note.id && l.targetNoteId !== note.id
      );
      this.state.noteVersions = this.state.noteVersions.filter((v) => v.noteId !== note.id);
      this.state.noteShares = this.state.noteShares.filter((s) => s.noteId !== note.id);
      this.state.noteEmbeddings = this.state.noteEmbeddings.filter((e) => e.noteId !== note.id);
      this.state.attachments = this.state.attachments.filter((a) => a.noteId !== note.id);
      this.persist();
      return { ok: true };
    }

    const now = new Date().toISOString();
    note.deletedAt = now;
    note.updatedAt = now;
    note.version += 1;
    rebuildNoteLinks(this.state, note);
    this.persist();
    return { ok: true, note: sanitizeNote(note) };
  }

  // Offline Metadata Delta Sync
  async applyMetadataSyncBatch(input: {
    workspaceId: string;
    actorId: string;
    mutations: MetadataMutation[];
  }): Promise<{ appliedMutationIds: string[]; folders: FolderDTO[]; notes: NoteDTO[] }> {
    const { workspaceId, actorId, mutations } = input;
    const appliedIds: string[] = [];

    for (const mut of mutations) {
      if (mut.workspaceId !== workspaceId) continue;
      if (this.state.processedMutationIds.includes(mut.clientMutationId)) {
        appliedIds.push(mut.clientMutationId);
        continue;
      }

      if (mut.entityType === 'folder') {
        const existing = this.state.folders.find(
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
            this.state.folders.push({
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
        const existing = this.state.notes.find(
          (n) => n.id === mut.entityId && n.workspaceId === workspaceId
        );
        if (mut.operation === 'delete' && existing) {
          if (new Date(mut.clientTimestamp).getTime() >= new Date(existing.updatedAt).getTime()) {
            existing.deletedAt = mut.clientTimestamp;
            existing.updatedAt = new Date().toISOString();
            rebuildNoteLinks(this.state, existing);
          }
        } else if (mut.operation === 'upsert') {
          const requestedFolderId =
            typeof mut.payload.folderId === 'string' ? mut.payload.folderId : null;
          const folderAlive =
            requestedFolderId !== null &&
            this.state.folders.some(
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
            if (existing.deletedAt && mut.payload.deletedAt === undefined) {
              existing.deletedAt = null;
            }
            existing.updatedAt = new Date().toISOString();
            existing.version += 1;
            rebuildNoteLinks(this.state, existing);
          } else {
            const isEncrypted = Boolean(mut.payload.isEncrypted);
            const blocks = Array.isArray(mut.payload.blocks)
              ? (mut.payload.blocks as NoteBlock[])
              : [{ id: `blk_${Date.now()}`, type: 'paragraph' as const, content: '' }];
            const note = makeNoteRecord({
              id: mut.entityId,
              workspaceId,
              folderId: folderAlive ? requestedFolderId : null,
              authorId: actorId,
              title: typeof mut.payload.title === 'string' ? mut.payload.title : 'Ghi chú Offline',
              blocks,
              tags: Array.isArray(mut.payload.tags) ? (mut.payload.tags as string[]) : [],
              isEncrypted,
              encryptedPayload:
                typeof mut.payload.encryptedPayload === 'string'
                  ? mut.payload.encryptedPayload
                  : null,
              isPinned: Boolean(mut.payload.isPinned),
            });
            note.createdAt = mut.clientTimestamp;
            this.state.notes.unshift(note);
            rebuildNoteLinks(this.state, note);
          }
        }
      }

      this.state.processedMutationIds.push(mut.clientMutationId);
      if (this.state.processedMutationIds.length > 2000) {
        this.state.processedMutationIds.shift();
      }
      appliedIds.push(mut.clientMutationId);
    }

    this.persist();
    const { folders, notes } = await this.getWorkspaceData(workspaceId);
    return { appliedMutationIds: appliedIds, folders, notes };
  }

  // Backlinks, Graph & Search
  async getBacklinks(noteId: string, workspaceId: string): Promise<BacklinkItemDTO[]> {
    const target = this.state.notes.find((n) => n.id === noteId && n.workspaceId === workspaceId);
    if (!target) return [];

    const incoming = this.state.noteLinks.filter((l) => l.targetNoteId === target.id);
    const linkedMentions: BacklinkItemDTO[] = [];

    for (const edge of incoming) {
      const source = this.state.notes.find(
        (n) =>
          n.id === edge.sourceNoteId &&
          n.workspaceId === workspaceId &&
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

    return linkedMentions;
  }

  async getWorkspaceGraph(
    workspaceId: string,
    centerNoteId?: string | null
  ): Promise<GraphResponseDTO> {
    const activeNotes = this.state.notes.filter(
      (n) => n.workspaceId === workspaceId && !n.deletedAt && !n.isArchived
    );
    const noteIdSet = new Set(activeNotes.map((n) => n.id));
    let edges = this.state.noteLinks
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

    return {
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
  }

  async searchNotes(workspaceId: string, q: string, tag?: string): Promise<NoteDTO[]> {
    const query = q.trim().toLowerCase();
    const queryAscii = stripVietnameseDiacritics(query);
    const tagFilter = (tag ?? '').trim().toLowerCase();

    return this.state.notes
      .filter((n) => {
        if (n.workspaceId !== workspaceId || n.deletedAt) return false;
        if (tagFilter && !n.tags.includes(tagFilter)) return false;
        if (!query) return true;
        const titleLower = n.title.toLowerCase();
        const titleAscii = stripVietnameseDiacritics(n.title);
        if (n.isEncrypted) {
          return titleLower.includes(query) || titleAscii.includes(queryAscii);
        }
        const plainAscii = stripVietnameseDiacritics(n.plainText);
        return (
          titleLower.includes(query) ||
          titleAscii.includes(queryAscii) ||
          n.plainText.toLowerCase().includes(query) ||
          plainAscii.includes(queryAscii) ||
          n.tags.some((t) => t.includes(query) || stripVietnameseDiacritics(t).includes(queryAscii))
        );
      })
      .map(sanitizeNote);
  }

  // Sharing & Public Links
  async getPublicNoteByToken(token: string): Promise<PublicNotePayload | null> {
    const share = this.state.noteShares.find((s) => s.publicToken === token);
    if (share) {
      if (isExpired(share.expiresAt)) return null;
      const note = this.state.notes.find(
        (n) => n.id === share.noteId && !n.deletedAt && !n.isEncrypted
      );
      if (!note) return null;
      return {
        id: note.id,
        title: note.title,
        blocks: note.blocks,
        tags: note.tags,
        updatedAt: note.updatedAt,
      };
    }

    // Legacy fallback if note.publicToken was populated directly
    const legacyNote = this.state.notes.find(
      (n) => n.publicToken === token && !n.deletedAt && !n.isEncrypted
    );
    if (!legacyNote) return null;
    return {
      id: legacyNote.id,
      title: legacyNote.title,
      blocks: legacyNote.blocks,
      tags: legacyNote.tags,
      updatedAt: legacyNote.updatedAt,
    };
  }

  async setPublicShare(
    noteId: string,
    enabled: boolean,
    expiresAt?: string | null
  ): Promise<{ publicToken: string | null; expiresAt: string | null }> {
    const note = this.state.notes.find((n) => n.id === noteId);
    if (!note) return { publicToken: null, expiresAt: null };

    const existing = this.state.noteShares.find(
      (s) => s.noteId === noteId && s.sharedWithUserId === null
    );

    if (!enabled) {
      this.state.noteShares = this.state.noteShares.filter(
        (s) => !(s.noteId === noteId && s.sharedWithUserId === null)
      );
      note.publicToken = null;
      note.updatedAt = new Date().toISOString();
      this.persist();
      return { publicToken: null, expiresAt: null };
    }

    const token = existing?.publicToken || note.publicToken || crypto.randomBytes(12).toString('hex');
    const exp = expiresAt ?? null;
    if (existing) {
      existing.publicToken = token;
      existing.expiresAt = exp;
    } else {
      this.state.noteShares.push({
        id: crypto.randomUUID(),
        noteId,
        sharedWithUserId: null,
        publicToken: token,
        permission: 'VIEW',
        expiresAt: exp,
      });
    }
    note.publicToken = token;
    note.updatedAt = new Date().toISOString();
    this.persist();
    return { publicToken: token, expiresAt: exp };
  }

  async upsertUserNoteShare(input: {
    noteId: string;
    sharedWithUserId: string;
    permission: SharePermission;
    expiresAt?: string | null;
  }): Promise<NoteShareDTO> {
    const existing = this.state.noteShares.find(
      (s) => s.noteId === input.noteId && s.sharedWithUserId === input.sharedWithUserId
    );
    const user = this.state.users.find((u) => u.id === input.sharedWithUserId);

    if (existing) {
      existing.permission = input.permission;
      existing.expiresAt = input.expiresAt ?? null;
      this.persist();
      return { ...existing, sharedWithEmail: user?.email ?? null };
    }

    const record: StoredNoteShare = {
      id: crypto.randomUUID(),
      noteId: input.noteId,
      sharedWithUserId: input.sharedWithUserId,
      publicToken: null,
      permission: input.permission,
      expiresAt: input.expiresAt ?? null,
    };
    this.state.noteShares.push(record);
    this.persist();
    return { ...record, sharedWithEmail: user?.email ?? null };
  }

  async listNoteShares(noteId: string): Promise<NoteShareDTO[]> {
    return this.state.noteShares
      .filter((s) => s.noteId === noteId)
      .map((s) => {
        const user = s.sharedWithUserId
          ? this.state.users.find((u) => u.id === s.sharedWithUserId)
          : null;
        return { ...s, sharedWithEmail: user?.email ?? null };
      });
  }

  async deleteNoteShare(noteId: string, shareId: string): Promise<boolean> {
    const idx = this.state.noteShares.findIndex((s) => s.id === shareId && s.noteId === noteId);
    if (idx === -1) return false;
    const removed = this.state.noteShares[idx];
    this.state.noteShares.splice(idx, 1);
    if (removed.sharedWithUserId === null) {
      const note = this.state.notes.find((n) => n.id === noteId);
      if (note) note.publicToken = null;
    }
    this.persist();
    return true;
  }

  async getUserNoteSharePermission(
    noteId: string,
    userId: string
  ): Promise<SharePermission | null> {
    const share = this.state.noteShares.find(
      (s) => s.noteId === noteId && s.sharedWithUserId === userId
    );
    if (!share || isExpired(share.expiresAt)) return null;
    return share.permission;
  }

  // Version History
  async listNoteVersions(noteId: string): Promise<NoteVersionDTO[]> {
    return this.state.noteVersions
      .filter((v) => v.noteId === noteId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async restoreNoteVersion(
    noteId: string,
    versionId: string,
    actorId: string
  ): Promise<NoteDTO | null> {
    const note = this.state.notes.find((n) => n.id === noteId);
    const version = this.state.noteVersions.find((v) => v.id === versionId && v.noteId === noteId);
    if (!note || !version || note.isEncrypted) return null;

    this.recordVersionSnapshot(note, actorId);
    note.title = version.title;
    note.blocks = structuredClone(version.blocks);
    note.plainText = blocksToPlainText(note.blocks);
    const doc = createYjsDoc();
    writeBlocksToYDoc(doc, note.blocks);
    note.yjsStateBase64 = uint8ArrayToBase64(Y.encodeStateAsUpdate(doc));
    note.version += 1;
    note.updatedAt = new Date().toISOString();
    note.deletedAt = null;
    rebuildNoteLinks(this.state, note);
    this.persist();
    return sanitizeNote(note);
  }

  // Attachments
  async createAttachment(input: {
    id: string;
    noteId: string;
    fileName: string;
    mimeType: string;
    fileSize: number;
    storageKey: string;
  }): Promise<AttachmentDTO> {
    const record: AttachmentDTO = {
      ...input,
      status: 'PENDING',
      createdAt: new Date().toISOString(),
    };
    this.state.attachments.push(record);
    this.persist();
    return record;
  }

  async findAttachmentById(attachmentId: string): Promise<AttachmentDTO | null> {
    return this.state.attachments.find((a) => a.id === attachmentId) ?? null;
  }

  async saveAttachmentData(attachmentId: string, data: Uint8Array): Promise<void> {
    this.attachmentBlobs.set(attachmentId, Buffer.from(data));
  }

  async getAttachmentData(attachmentId: string): Promise<Buffer | null> {
    return this.attachmentBlobs.get(attachmentId) ?? null;
  }

  async listNoteAttachments(noteId: string): Promise<AttachmentDTO[]> {
    return this.state.attachments
      .filter((a) => a.noteId === noteId && a.status !== 'ORPHANED')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async updateAttachmentStatus(
    attachmentId: string,
    status: AttachmentStatus,
    workspaceIdForQuota?: string
  ): Promise<AttachmentDTO | null> {
    const att = this.state.attachments.find((a) => a.id === attachmentId);
    if (!att) return null;
    const prevStatus = att.status;
    att.status = status;

    if (workspaceIdForQuota) {
      const quota = this.state.quotas.find((q) => q.workspaceId === workspaceIdForQuota);
      if (quota) {
        if (prevStatus !== 'ACTIVE' && status === 'ACTIVE') {
          quota.storageBytesUsed += att.fileSize;
        } else if (prevStatus === 'ACTIVE' && status !== 'ACTIVE') {
          quota.storageBytesUsed = Math.max(0, quota.storageBytesUsed - att.fileSize);
        }
      }
    }

    this.persist();
    return att;
  }

  async deleteAttachment(attachmentId: string, workspaceId: string): Promise<AttachmentDTO | null> {
    const idx = this.state.attachments.findIndex((a) => a.id === attachmentId);
    if (idx === -1) return null;
    const [removed] = this.state.attachments.splice(idx, 1);
    if (removed.status === 'ACTIVE') {
      const quota = this.state.quotas.find((q) => q.workspaceId === workspaceId);
      if (quota) {
        quota.storageBytesUsed = Math.max(0, quota.storageBytesUsed - removed.fileSize);
      }
    }
    this.persist();
    return removed;
  }

  async cleanupStaleAttachments(
    workspaceId: string,
    olderThanIso: string
  ): Promise<{ deletedCount: number; freedBytes: number; storageKeys: string[] }> {
    const cutoff = new Date(olderThanIso).getTime();
    const wsNoteIds = new Set(
      this.state.notes.filter((n) => n.workspaceId === workspaceId).map((n) => n.id)
    );
    const toRemove = this.state.attachments.filter(
      (a) =>
        wsNoteIds.has(a.noteId) &&
        (a.status === 'PENDING' || a.status === 'ORPHANED') &&
        new Date(a.createdAt).getTime() <= cutoff
    );
    const removeIds = new Set(toRemove.map((a) => a.id));
    this.state.attachments = this.state.attachments.filter((a) => !removeIds.has(a.id));
    const freedBytes = toRemove.reduce((acc, a) => acc + a.fileSize, 0);
    this.persist();
    return {
      deletedCount: toRemove.length,
      freedBytes,
      storageKeys: toRemove.map((a) => a.storageKey),
    };
  }

  // Quota & Audit Logs
  async getUsageQuota(workspaceId: string): Promise<UsageQuotaDTO | null> {
    return this.state.quotas.find((q) => q.workspaceId === workspaceId) ?? null;
  }

  async consumeAiQuota(workspaceId: string, tokensDelta: number): Promise<UsageQuotaDTO | null> {
    const q = this.state.quotas.find((item) => item.workspaceId === workspaceId);
    if (!q) return null;
    q.aiTokensUsed += Math.max(0, Math.round(tokensDelta));
    this.persist();
    return { ...q };
  }

  async addAuditLog(entry: Omit<AuditLogDTO, 'id' | 'createdAt'>): Promise<void> {
    this.state.auditLogs.unshift({
      ...entry,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    });
    if (this.state.auditLogs.length > 500) {
      this.state.auditLogs.length = 500;
    }
    this.persist();
  }

  async listAuditLogs(workspaceId: string, actorId: string, limit = 25): Promise<AuditLogDTO[]> {
    return this.state.auditLogs
      .filter((l) => l.workspaceId === workspaceId || l.actorId === actorId)
      .slice(0, limit);
  }

  // Vector Embeddings (In-memory cosine similarity matching pgvector behavior)
  async replaceNoteEmbeddings(
    noteId: string,
    chunks: { chunkIndex: number; chunkContent: string; embedding: number[] }[]
  ): Promise<void> {
    this.state.noteEmbeddings = this.state.noteEmbeddings.filter((e) => e.noteId !== noteId);
    for (const chunk of chunks) {
      this.state.noteEmbeddings.push({
        id: crypto.randomUUID(),
        noteId,
        chunkIndex: chunk.chunkIndex,
        chunkContent: chunk.chunkContent,
        embedding: chunk.embedding,
      });
    }
    this.persist();
  }

  async searchNoteEmbeddings(input: {
    workspaceId: string;
    queryEmbedding: number[];
    topK?: number;
    excludeNoteId?: string;
  }): Promise<AiSourceDTO[]> {
    const topK = input.topK ?? 5;
    const allowedNotes = new Map(
      this.state.notes
        .filter(
          (n) =>
            n.workspaceId === input.workspaceId &&
            !n.deletedAt &&
            !n.isEncrypted &&
            n.id !== input.excludeNoteId
        )
        .map((n) => [n.id, n])
    );

    const scored: AiSourceDTO[] = [];
    for (const chunk of this.state.noteEmbeddings) {
      const note = allowedNotes.get(chunk.noteId);
      if (!note) continue;
      const score = cosineSimilarity(input.queryEmbedding, chunk.embedding);
      if (score <= 0) continue;
      scored.push({
        noteId: note.id,
        title: note.title,
        score: Number(score.toFixed(4)),
        snippet: chunk.chunkContent.slice(0, 260),
        chunkIndex: chunk.chunkIndex,
      });
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK);
  }
}
