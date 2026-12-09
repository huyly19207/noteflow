import crypto from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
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
import { stripVietnameseDiacritics, vectorToPgLiteral } from '../services/text-utils.js';
import type {
  PublicNotePayload,
  RefreshTokenRecord,
  StorageRepository,
  StoredNote,
  StoredUser,
} from './types.js';

type PrismaNoteWithRelations = Prisma.NoteGetPayload<{
  include: {
    tags: { include: { tag: true } };
    shares: true;
  };
}>;

function parseBlocks(raw: Prisma.JsonValue): NoteBlock[] {
  return Array.isArray(raw) ? (raw as unknown as NoteBlock[]) : [];
}

function toPrismaBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes);
}

function isExpiredDate(date: Date | null): boolean {
  return Boolean(date && date.getTime() <= Date.now());
}

function mapFolder(f: {
  id: string;
  workspaceId: string;
  parentId: string | null;
  name: string;
  icon: string | null;
  color: string | null;
  sortOrder: number;
  version: number;
  deletedAt: Date | null;
  updatedAt: Date;
}): FolderDTO {
  return {
    id: f.id,
    workspaceId: f.workspaceId,
    parentId: f.parentId,
    name: f.name,
    icon: f.icon,
    color: f.color,
    sortOrder: f.sortOrder,
    version: f.version,
    deletedAt: f.deletedAt ? f.deletedAt.toISOString() : null,
    updatedAt: f.updatedAt.toISOString(),
  };
}

function mapNote(n: PrismaNoteWithRelations): NoteDTO {
  const publicShare = n.shares.find(
    (s) => s.sharedWithUserId === null && s.publicToken && !isExpiredDate(s.expiresAt)
  );
  return {
    id: n.id,
    workspaceId: n.workspaceId,
    folderId: n.folderId,
    authorId: n.authorId,
    title: n.title,
    blocks: parseBlocks(n.contentBlocks),
    plainText: n.plainText,
    tags: n.tags.map((nt) => nt.tag.name),
    isEncrypted: n.isEncrypted,
    encryptedPayload: n.encryptedPayload,
    isPinned: n.isPinned,
    isArchived: n.isArchived,
    publicToken: publicShare?.publicToken ?? null,
    version: n.version,
    deletedAt: n.deletedAt ? n.deletedAt.toISOString() : null,
    createdAt: n.createdAt.toISOString(),
    updatedAt: n.updatedAt.toISOString(),
  };
}

function mapStoredNote(n: PrismaNoteWithRelations): StoredNote {
  return {
    ...mapNote(n),
    yjsStateBase64: n.yjsState ? uint8ArrayToBase64(new Uint8Array(n.yjsState)) : null,
  };
}

function mapAttachment(a: {
  id: string;
  noteId: string;
  fileName: string;
  mimeType: string;
  fileSize: bigint;
  storageKey: string;
  status: AttachmentStatus;
  createdAt: Date;
}): AttachmentDTO {
  return {
    id: a.id,
    noteId: a.noteId,
    fileName: a.fileName,
    mimeType: a.mimeType,
    fileSize: Number(a.fileSize),
    storageKey: a.storageKey,
    status: a.status,
    createdAt: a.createdAt.toISOString(),
  };
}

export class PrismaStorageRepository implements StorageRepository {
  public readonly driverName = 'prisma' as const;
  private readonly prisma: PrismaClient;

  constructor(prismaClient?: PrismaClient) {
    this.prisma = prismaClient ?? new PrismaClient();
  }

  async init(): Promise<void> {
    await this.prisma.$connect();
  }

  async close(): Promise<void> {
    await this.prisma.$disconnect();
  }

  private async syncNoteTags(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    noteId: string,
    tagNames: string[]
  ): Promise<void> {
    const normalized = Array.from(
      new Set(tagNames.map((t) => t.trim().toLowerCase()).filter(Boolean))
    );
    await tx.noteTag.deleteMany({ where: { noteId } });
    if (normalized.length === 0) return;

    for (const name of normalized) {
      const tag = await tx.tag.upsert({
        where: { workspaceId_name: { workspaceId, name } },
        update: { deletedAt: null },
        create: { workspaceId, name },
      });
      await tx.noteTag.create({ data: { noteId, tagId: tag.id } });
    }
  }

  private async rebuildNoteLinks(
    tx: Prisma.TransactionClient,
    note: { id: string; workspaceId: string; title: string; plainText: string; isEncrypted: boolean; deletedAt: Date | null }
  ): Promise<void> {
    await tx.noteLink.deleteMany({ where: { sourceNoteId: note.id } });
    if (note.isEncrypted || note.deletedAt) return;

    const matches = extractWikiLinks(`${note.title}\n${note.plainText}`);
    if (matches.length === 0) return;

    const workspaceNotes = await tx.note.findMany({
      where: {
        workspaceId: note.workspaceId,
        deletedAt: null,
        id: { not: note.id },
      },
      select: { id: true, title: true },
    });

    const seenTargets = new Set<string>();
    for (const match of matches) {
      const target = workspaceNotes.find(
        (n) => n.title.trim().toLowerCase() === match.targetTitle.toLowerCase()
      );
      if (target && !seenTargets.has(target.id)) {
        seenTargets.add(target.id);
        await tx.noteLink.create({
          data: {
            sourceNoteId: note.id,
            targetNoteId: target.id,
            anchorText: match.alias ?? match.targetTitle,
          },
        });
      }
    }
  }

  private async createVersionSnapshot(
    tx: Prisma.TransactionClient,
    note: { id: string; title: string; contentBlocks: Prisma.JsonValue; isEncrypted: boolean },
    editedBy: string
  ): Promise<void> {
    if (note.isEncrypted) return;
    await tx.noteVersion.create({
      data: {
        noteId: note.id,
        editedBy,
        snapshotContent: {
          title: note.title,
          blocks: parseBlocks(note.contentBlocks),
        } as unknown as Prisma.InputJsonValue,
      },
    });

    // Keep latest 50 versions per note
    const oldVersions = await tx.noteVersion.findMany({
      where: { noteId: note.id },
      orderBy: { createdAt: 'desc' },
      skip: 50,
      select: { id: true },
    });
    if (oldVersions.length > 0) {
      await tx.noteVersion.deleteMany({
        where: { id: { in: oldVersions.map((v) => v.id) } },
      });
    }
  }

  // Auth & Users
  async findUserByEmail(email: string): Promise<StoredUser | null> {
    const u = await this.prisma.user.findUnique({ where: { email } });
    if (!u || !u.passwordHash) return null;
    return {
      id: u.id,
      email: u.email,
      passwordHash: u.passwordHash,
      fullName: u.fullName,
      avatarUrl: u.avatarUrl,
      totpSecret: u.totpSecret,
      totpLastStep: u.totpLastStep,
      totpBackupCodes: Array.isArray(u.totpBackupCodes)
        ? (u.totpBackupCodes as string[])
        : null,
      totpEnabled: Boolean(u.totpSecret),
      createdAt: u.createdAt.toISOString(),
    };
  }

  async findUserById(userId: string): Promise<StoredUser | null> {
    const u = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!u || !u.passwordHash) return null;
    return {
      id: u.id,
      email: u.email,
      passwordHash: u.passwordHash,
      fullName: u.fullName,
      avatarUrl: u.avatarUrl,
      totpSecret: u.totpSecret,
      totpLastStep: u.totpLastStep,
      totpBackupCodes: Array.isArray(u.totpBackupCodes)
        ? (u.totpBackupCodes as string[])
        : null,
      totpEnabled: Boolean(u.totpSecret),
      createdAt: u.createdAt.toISOString(),
    };
  }

  async setUserTotpSecret(
    userId: string,
    totpSecret: string | null,
    options?: { totpLastStep?: number | null; totpBackupCodes?: string[] | null }
  ): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        totpSecret,
        totpLastStep: totpSecret ? (options?.totpLastStep ?? null) : null,
        totpBackupCodes:
          totpSecret && options?.totpBackupCodes
            ? (options.totpBackupCodes as unknown as Prisma.InputJsonValue)
            : Prisma.DbNull,
      },
    });
  }

  async updateUserTotpState(
    userId: string,
    patch: { totpLastStep?: number | null; totpBackupCodes?: string[] | null }
  ): Promise<void> {
    const data: Prisma.UserUpdateInput = {};
    if (patch.totpLastStep !== undefined) data.totpLastStep = patch.totpLastStep;
    if (patch.totpBackupCodes !== undefined) {
      data.totpBackupCodes = patch.totpBackupCodes
        ? (patch.totpBackupCodes as unknown as Prisma.InputJsonValue)
        : Prisma.DbNull;
    }
    await this.prisma.user.update({
      where: { id: userId },
      data,
    });
  }

  async createUserWithPersonalWorkspace(input: {
    email: string;
    passwordHash: string;
    fullName: string;
  }): Promise<{ user: StoredUser; workspaceId: string }> {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: input.email,
          passwordHash: input.passwordHash,
          fullName: input.fullName,
        },
      });
      const ws = await tx.workspace.create({
        data: {
          name: `Second Brain của ${user.fullName}`,
          type: 'PERSONAL',
          ownerId: user.id,
        },
      });
      await tx.workspaceMember.create({
        data: { workspaceId: ws.id, userId: user.id, role: 'OWNER' },
      });
      await tx.usageQuota.create({
        data: {
          workspaceId: ws.id,
          aiTokensUsed: 0,
          aiTokensLimit: 100000,
          storageBytesUsed: BigInt(0),
          storageLimit: BigInt(1073741824),
          resetAt: new Date(Date.now() + 30 * 86400_000),
        },
      });
      return {
        user: {
          id: user.id,
          email: user.email,
          passwordHash: user.passwordHash ?? '',
          fullName: user.fullName,
          avatarUrl: user.avatarUrl,
          createdAt: user.createdAt.toISOString(),
        },
        workspaceId: ws.id,
      };
    });
  }

  async createRefreshToken(record: RefreshTokenRecord): Promise<void> {
    await this.prisma.refreshToken.create({
      data: {
        jti: record.jti,
        familyId: record.familyId,
        userId: record.userId,
        used: record.used,
        revoked: record.revoked,
        expiresAt: new Date(record.expiresAt),
      },
    });
  }

  async findRefreshToken(jti: string): Promise<RefreshTokenRecord | null> {
    const r = await this.prisma.refreshToken.findUnique({ where: { jti } });
    if (!r) return null;
    return {
      jti: r.jti,
      familyId: r.familyId,
      userId: r.userId,
      used: r.used,
      revoked: r.revoked,
      expiresAt: r.expiresAt.toISOString(),
    };
  }

  async markRefreshTokenUsed(jti: string): Promise<void> {
    await this.prisma.refreshToken.update({ where: { jti }, data: { used: true } });
  }

  async revokeRefreshTokenFamily(familyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { familyId },
      data: { revoked: true },
    });
  }

  async revokeAllUserRefreshTokens(userId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId },
      data: { revoked: true },
    });
  }

  // Workspaces & RBAC
  async getUserWorkspaces(userId: string): Promise<WorkspaceDTO[]> {
    const memberships = await this.prisma.workspaceMember.findMany({
      where: { userId },
      include: { workspace: true },
      orderBy: { workspace: { createdAt: 'asc' } },
    });
    return memberships.map((m) => ({
      id: m.workspace.id,
      name: m.workspace.name,
      type: m.workspace.type,
      ownerId: m.workspace.ownerId,
      role: m.role,
      createdAt: m.workspace.createdAt.toISOString(),
    }));
  }

  async getWorkspaceMember(
    workspaceId: string,
    userId: string
  ): Promise<{ role: WorkspaceRole } | null> {
    const m = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { role: true },
    });
    return m ? { role: m.role } : null;
  }

  async createWorkspace(input: {
    name: string;
    type: WorkspaceType;
    ownerId: string;
  }): Promise<WorkspaceDTO> {
    return this.prisma.$transaction(async (tx) => {
      const ws = await tx.workspace.create({
        data: {
          name: input.name,
          type: input.type,
          ownerId: input.ownerId,
        },
      });
      await tx.workspaceMember.create({
        data: { workspaceId: ws.id, userId: input.ownerId, role: 'OWNER' },
      });
      await tx.usageQuota.create({
        data: {
          workspaceId: ws.id,
          aiTokensUsed: 0,
          aiTokensLimit: input.type === 'TEAM' ? 250000 : 100000,
          storageBytesUsed: BigInt(0),
          storageLimit: BigInt(input.type === 'TEAM' ? 5368709120 : 1073741824),
          resetAt: new Date(Date.now() + 30 * 86400_000),
        },
      });
      return {
        id: ws.id,
        name: ws.name,
        type: ws.type,
        ownerId: ws.ownerId,
        role: 'OWNER',
        createdAt: ws.createdAt.toISOString(),
      };
    });
  }

  async listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMemberDTO[]> {
    const members = await this.prisma.workspaceMember.findMany({
      where: { workspaceId },
      include: { user: true },
    });
    return members.map((m) => ({
      workspaceId: m.workspaceId,
      userId: m.userId,
      email: m.user.email,
      fullName: m.user.fullName,
      avatarUrl: m.user.avatarUrl,
      role: m.role,
    }));
  }

  async upsertWorkspaceMember(input: {
    workspaceId: string;
    userId: string;
    role: WorkspaceRole;
  }): Promise<WorkspaceMemberDTO> {
    const m = await this.prisma.workspaceMember.upsert({
      where: {
        workspaceId_userId: { workspaceId: input.workspaceId, userId: input.userId },
      },
      update: { role: input.role },
      create: {
        workspaceId: input.workspaceId,
        userId: input.userId,
        role: input.role,
      },
      include: { user: true },
    });
    return {
      workspaceId: m.workspaceId,
      userId: m.userId,
      email: m.user.email,
      fullName: m.user.fullName,
      avatarUrl: m.user.avatarUrl,
      role: m.role,
    };
  }

  async removeWorkspaceMember(workspaceId: string, userId: string): Promise<void> {
    await this.prisma.workspaceMember.deleteMany({
      where: { workspaceId, userId },
    });
  }

  // Folders
  async getWorkspaceData(workspaceId: string): Promise<{ folders: FolderDTO[]; notes: NoteDTO[] }> {
    const [folders, notes] = await Promise.all([
      this.prisma.folder.findMany({
        where: { workspaceId },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.note.findMany({
        where: { workspaceId },
        include: { tags: { include: { tag: true } }, shares: true },
        orderBy: [{ isPinned: 'desc' }, { updatedAt: 'desc' }],
      }),
    ]);
    return {
      folders: folders.map(mapFolder),
      notes: notes.map(mapNote),
    };
  }

  async findFolderById(folderId: string): Promise<FolderDTO | null> {
    const f = await this.prisma.folder.findUnique({ where: { id: folderId } });
    return f ? mapFolder(f) : null;
  }

  async createFolder(input: {
    id?: string;
    workspaceId: string;
    parentId?: string | null;
    name: string;
    icon?: string | null;
    color?: string | null;
  }): Promise<FolderDTO> {
    const count = await this.prisma.folder.count({ where: { workspaceId: input.workspaceId } });
    const f = await this.prisma.folder.create({
      data: {
        id: input.id ?? crypto.randomUUID(),
        workspaceId: input.workspaceId,
        parentId: input.parentId ?? null,
        name: input.name.trim(),
        icon: input.icon ?? '📁',
        color: input.color ?? '#FBBF24',
        sortOrder: count,
      },
    });
    return mapFolder(f);
  }

  async updateFolder(
    folderId: string,
    patch: { name?: string; color?: string | null; deletedAt?: string | null }
  ): Promise<FolderDTO | null> {
    const existing = await this.prisma.folder.findUnique({ where: { id: folderId } });
    if (!existing) return null;

    const updated = await this.prisma.folder.update({
      where: { id: folderId },
      data: {
        ...(patch.name !== undefined && patch.name.trim() ? { name: patch.name.trim() } : {}),
        ...(patch.color !== undefined ? { color: patch.color } : {}),
        ...(patch.deletedAt !== undefined
          ? { deletedAt: patch.deletedAt ? new Date(patch.deletedAt) : null }
          : {}),
        version: { increment: 1 },
      },
    });
    return mapFolder(updated);
  }

  async deleteFolder(
    folderId: string,
    permanent: boolean
  ): Promise<{ ok: boolean; folder?: FolderDTO }> {
    const existing = await this.prisma.folder.findUnique({ where: { id: folderId } });
    if (!existing) return { ok: false };

    return this.prisma.$transaction(async (tx) => {
      await tx.note.updateMany({
        where: { folderId },
        data: { folderId: null },
      });

      if (permanent) {
        await tx.folder.delete({ where: { id: folderId } });
        return { ok: true };
      }

      const soft = await tx.folder.update({
        where: { id: folderId },
        data: { deletedAt: new Date(), version: { increment: 1 } },
      });
      return { ok: true, folder: mapFolder(soft) };
    });
  }

  async emptyTrashedFolders(workspaceId: string): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const trashed = await tx.folder.findMany({
        where: { workspaceId, deletedAt: { not: null } },
        select: { id: true },
      });
      if (trashed.length === 0) return 0;
      const ids = trashed.map((f) => f.id);
      await tx.note.updateMany({
        where: { folderId: { in: ids } },
        data: { folderId: null },
      });
      const res = await tx.folder.deleteMany({ where: { id: { in: ids } } });
      return res.count;
    });
  }

  // Notes
  async findNoteById(noteId: string): Promise<StoredNote | null> {
    const n = await this.prisma.note.findUnique({
      where: { id: noteId },
      include: { tags: { include: { tag: true } }, shares: true },
    });
    return n ? mapStoredNote(n) : null;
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
    const isEncrypted = Boolean(input.isEncrypted);
    const blocks: NoteBlock[] = isEncrypted
      ? []
      : input.blocks && input.blocks.length > 0
        ? input.blocks
        : [{ id: `blk_${Date.now()}`, type: 'paragraph', content: '' }];

    const plainText = isEncrypted ? '' : blocksToPlainText(blocks);
    const inlineTags = isEncrypted ? [] : extractInlineTags(plainText);
    const mergedTags = Array.from(new Set([...(input.tags ?? []), ...inlineTags]));

    const doc = createYjsDoc();
    if (!isEncrypted) {
      writeBlocksToYDoc(doc, blocks);
    }

    return this.prisma.$transaction(async (tx) => {
      let validFolderId: string | null = null;
      if (input.folderId) {
        const folder = await tx.folder.findFirst({
          where: { id: input.folderId, workspaceId: input.workspaceId, deletedAt: null },
          select: { id: true },
        });
        validFolderId = folder?.id ?? null;
      }

      const created = await tx.note.create({
        data: {
          id: input.id ?? crypto.randomUUID(),
          workspaceId: input.workspaceId,
          folderId: validFolderId,
          authorId: input.authorId,
          title: input.title.trim() || 'Ghi chú mới',
          contentBlocks: blocks as unknown as Prisma.InputJsonValue,
          plainText,
          yjsState: isEncrypted ? null : toPrismaBytes(Y.encodeStateAsUpdate(doc)),
          isEncrypted,
          encryptedPayload: isEncrypted ? (input.encryptedPayload ?? null) : null,
        },
      });

      if (!isEncrypted && mergedTags.length > 0) {
        await this.syncNoteTags(tx, input.workspaceId, created.id, mergedTags);
      }
      await this.rebuildNoteLinks(tx, created);

      const full = await tx.note.findUniqueOrThrow({
        where: { id: created.id },
        include: { tags: { include: { tag: true } }, shares: true },
      });
      return mapNote(full);
    });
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
    const existing = await this.prisma.note.findUnique({ where: { id: noteId } });
    if (!existing) return null;

    return this.prisma.$transaction(async (tx) => {
      let resolvedFolderId: string | null | undefined = undefined;
      if (patch.folderId !== undefined) {
        if (patch.folderId === null) {
          resolvedFolderId = null;
        } else {
          const alive = await tx.folder.findFirst({
            where: { id: patch.folderId, workspaceId: existing.workspaceId, deletedAt: null },
            select: { id: true },
          });
          resolvedFolderId = alive ? alive.id : null;
        }
      }

      const updated = await tx.note.update({
        where: { id: noteId },
        data: {
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(resolvedFolderId !== undefined ? { folderId: resolvedFolderId } : {}),
          ...(patch.isPinned !== undefined ? { isPinned: patch.isPinned } : {}),
          ...(patch.isArchived !== undefined ? { isArchived: patch.isArchived } : {}),
          ...(patch.deletedAt !== undefined
            ? { deletedAt: patch.deletedAt ? new Date(patch.deletedAt) : null }
            : {}),
          version: { increment: 1 },
        },
      });

      if (patch.tags !== undefined && !existing.isEncrypted) {
        await this.syncNoteTags(tx, existing.workspaceId, noteId, patch.tags);
      }
      await this.rebuildNoteLinks(tx, updated);

      const full = await tx.note.findUniqueOrThrow({
        where: { id: noteId },
        include: { tags: { include: { tag: true } }, shares: true },
      });
      return mapNote(full);
    });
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
    const existing = await this.prisma.note.findUnique({
      where: { id: noteId },
      include: { tags: { include: { tag: true } } },
    });
    if (!existing) return null;

    return this.prisma.$transaction(async (tx) => {
      if (existing.isEncrypted) {
        const updated = await tx.note.update({
          where: { id: noteId },
          data: {
            encryptedPayload: payload.encryptedPayload ?? null,
            contentBlocks: [] as unknown as Prisma.InputJsonValue,
            plainText: '',
            deletedAt: null,
            version: { increment: 1 },
          },
        });
        await this.rebuildNoteLinks(tx, updated);
        const full = await tx.note.findUniqueOrThrow({
          where: { id: noteId },
          include: { tags: { include: { tag: true } }, shares: true },
        });
        return mapNote(full);
      }

      await this.createVersionSnapshot(tx, existing, actorId);

      const prevYjsBase64 = existing.yjsState
        ? uint8ArrayToBase64(new Uint8Array(existing.yjsState))
        : null;
      let nextBlocks = parseBlocks(existing.contentBlocks);
      let nextYjsBuf: Uint8Array<ArrayBuffer> | null = existing.yjsState
        ? toPrismaBytes(existing.yjsState)
        : null;

      if (payload.yjsStateBase64) {
        const doc = createYjsDoc(prevYjsBase64);
        Y.applyUpdate(doc, Buffer.from(payload.yjsStateBase64, 'base64'));
        nextYjsBuf = toPrismaBytes(Y.encodeStateAsUpdate(doc));
        nextBlocks = readBlocksFromYDoc(doc);
      } else if (payload.blocks) {
        const doc = createYjsDoc(prevYjsBase64);
        writeBlocksToYDoc(doc, payload.blocks);
        nextYjsBuf = toPrismaBytes(Y.encodeStateAsUpdate(doc));
        nextBlocks = payload.blocks;
      }

      const plainText = blocksToPlainText(nextBlocks);
      const inlineTags = extractInlineTags(plainText);
      const mergedTags = Array.from(
        new Set([...existing.tags.map((nt) => nt.tag.name), ...inlineTags])
      );

      const updated = await tx.note.update({
        where: { id: noteId },
        data: {
          ...(typeof payload.title === 'string' ? { title: payload.title } : {}),
          contentBlocks: nextBlocks as unknown as Prisma.InputJsonValue,
          plainText,
          yjsState: nextYjsBuf,
          deletedAt: null, // Edit-wins-over-Delete
          version: { increment: 1 },
        },
      });

      await this.syncNoteTags(tx, existing.workspaceId, noteId, mergedTags);
      await this.rebuildNoteLinks(tx, updated);

      const full = await tx.note.findUniqueOrThrow({
        where: { id: noteId },
        include: { tags: { include: { tag: true } }, shares: true },
      });
      return mapNote(full);
    });
  }

  async deleteNote(noteId: string, permanent: boolean): Promise<{ ok: boolean; note?: NoteDTO }> {
    const existing = await this.prisma.note.findUnique({ where: { id: noteId } });
    if (!existing) return { ok: false };

    if (permanent) {
      await this.prisma.note.delete({ where: { id: noteId } });
      return { ok: true };
    }

    return this.prisma.$transaction(async (tx) => {
      const soft = await tx.note.update({
        where: { id: noteId },
        data: { deletedAt: new Date(), version: { increment: 1 } },
      });
      await this.rebuildNoteLinks(tx, soft);
      const full = await tx.note.findUniqueOrThrow({
        where: { id: noteId },
        include: { tags: { include: { tag: true } }, shares: true },
      });
      return { ok: true, note: mapNote(full) };
    });
  }

  // Offline Metadata Delta Sync
  async applyMetadataSyncBatch(input: {
    workspaceId: string;
    actorId: string;
    mutations: MetadataMutation[];
  }): Promise<{ appliedMutationIds: string[]; folders: FolderDTO[]; notes: NoteDTO[] }> {
    const { workspaceId, actorId, mutations } = input;
    const appliedIds: string[] = [];

    await this.prisma.$transaction(async (tx) => {
      for (const mut of mutations) {
        if (mut.workspaceId !== workspaceId) continue;

        const already = await tx.processedMutation.findUnique({
          where: { clientMutationId: mut.clientMutationId },
        });
        if (already) {
          appliedIds.push(mut.clientMutationId);
          continue;
        }

        if (mut.entityType === 'folder') {
          const existing = await tx.folder.findFirst({
            where: { id: mut.entityId, workspaceId },
          });
          if (mut.operation === 'delete' && existing) {
            await tx.folder.update({
              where: { id: existing.id },
              data: { deletedAt: new Date(mut.clientTimestamp), version: { increment: 1 } },
            });
          } else if (mut.operation === 'upsert') {
            if (existing) {
              await tx.folder.update({
                where: { id: existing.id },
                data: {
                  ...(typeof mut.payload.name === 'string' ? { name: mut.payload.name } : {}),
                  ...(typeof mut.payload.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(mut.payload.color)
                    ? { color: mut.payload.color }
                    : {}),
                  version: { increment: 1 },
                },
              });
            } else {
              await tx.folder.create({
                data: {
                  id: mut.entityId,
                  workspaceId,
                  parentId: typeof mut.payload.parentId === 'string' ? mut.payload.parentId : null,
                  name: typeof mut.payload.name === 'string' ? mut.payload.name : 'Thư mục mới',
                  icon: typeof mut.payload.icon === 'string' ? mut.payload.icon : '📁',
                  color: typeof mut.payload.color === 'string' ? mut.payload.color : '#FBBF24',
                },
              });
            }
          }
        } else if (mut.entityType === 'note') {
          const existing = await tx.note.findFirst({
            where: { id: mut.entityId, workspaceId },
          });
          if (mut.operation === 'delete' && existing) {
            if (new Date(mut.clientTimestamp).getTime() >= existing.updatedAt.getTime()) {
              const deleted = await tx.note.update({
                where: { id: existing.id },
                data: { deletedAt: new Date(mut.clientTimestamp), version: { increment: 1 } },
              });
              await this.rebuildNoteLinks(tx, deleted);
            }
          } else if (mut.operation === 'upsert') {
            const requestedFolderId =
              typeof mut.payload.folderId === 'string' ? mut.payload.folderId : null;
            const folderAlive = requestedFolderId
              ? Boolean(
                  await tx.folder.findFirst({
                    where: { id: requestedFolderId, workspaceId, deletedAt: null },
                    select: { id: true },
                  })
                )
              : false;

            if (existing) {
              const nextBlocks =
                Array.isArray(mut.payload.blocks) && !existing.isEncrypted
                  ? (mut.payload.blocks as NoteBlock[])
                  : undefined;
              const updated = await tx.note.update({
                where: { id: existing.id },
                data: {
                  ...(typeof mut.payload.title === 'string' ? { title: mut.payload.title } : {}),
                  ...(mut.payload.folderId !== undefined
                    ? { folderId: folderAlive ? requestedFolderId : null }
                    : {}),
                  ...(nextBlocks
                    ? {
                        contentBlocks: nextBlocks as unknown as Prisma.InputJsonValue,
                        plainText: blocksToPlainText(nextBlocks),
                      }
                    : {}),
                  ...(typeof mut.payload.encryptedPayload === 'string' && existing.isEncrypted
                    ? { encryptedPayload: mut.payload.encryptedPayload }
                    : {}),
                  ...(existing.deletedAt && mut.payload.deletedAt === undefined
                    ? { deletedAt: null }
                    : {}),
                  version: { increment: 1 },
                },
              });
              await this.rebuildNoteLinks(tx, updated);
            } else {
              const isEncrypted = Boolean(mut.payload.isEncrypted);
              const blocks = Array.isArray(mut.payload.blocks)
                ? (mut.payload.blocks as NoteBlock[])
                : [{ id: `blk_${Date.now()}`, type: 'paragraph' as const, content: '' }];
              const plainText = isEncrypted ? '' : blocksToPlainText(blocks);
              const created = await tx.note.create({
                data: {
                  id: mut.entityId,
                  workspaceId,
                  folderId: folderAlive ? requestedFolderId : null,
                  authorId: actorId,
                  title: typeof mut.payload.title === 'string' ? mut.payload.title : 'Ghi chú Offline',
                  contentBlocks: (isEncrypted ? [] : blocks) as unknown as Prisma.InputJsonValue,
                  plainText,
                  isEncrypted,
                  encryptedPayload:
                    typeof mut.payload.encryptedPayload === 'string'
                      ? mut.payload.encryptedPayload
                      : null,
                  isPinned: Boolean(mut.payload.isPinned),
                },
              });
              if (!isEncrypted && Array.isArray(mut.payload.tags)) {
                await this.syncNoteTags(tx, workspaceId, created.id, mut.payload.tags as string[]);
              }
              await this.rebuildNoteLinks(tx, created);
            }
          }
        }

        await tx.processedMutation.create({
          data: { clientMutationId: mut.clientMutationId, workspaceId },
        });
        appliedIds.push(mut.clientMutationId);
      }
    });

    const { folders, notes } = await this.getWorkspaceData(workspaceId);
    return { appliedMutationIds: appliedIds, folders, notes };
  }

  // Backlinks, Graph & Search
  async getBacklinks(noteId: string, workspaceId: string): Promise<BacklinkItemDTO[]> {
    const target = await this.prisma.note.findFirst({
      where: { id: noteId, workspaceId },
      select: { id: true, title: true },
    });
    if (!target) return [];

    const incoming = await this.prisma.noteLink.findMany({
      where: {
        targetNoteId: target.id,
        sourceNote: {
          workspaceId,
          deletedAt: null,
          isEncrypted: false,
        },
      },
      include: { sourceNote: true },
    });

    return incoming.map((edge) => ({
      sourceNoteId: edge.sourceNote.id,
      title: edge.sourceNote.title,
      snippet: buildBacklinkSnippet(edge.sourceNote.plainText, target.title),
      updatedAt: edge.sourceNote.updatedAt.toISOString(),
    }));
  }

  async getWorkspaceGraph(
    workspaceId: string,
    centerNoteId?: string | null
  ): Promise<GraphResponseDTO> {
    const activeNotes = await this.prisma.note.findMany({
      where: { workspaceId, deletedAt: null, isArchived: false },
      include: { tags: { include: { tag: true } } },
    });
    const noteIdSet = new Set(activeNotes.map((n) => n.id));
    const links = await this.prisma.noteLink.findMany({
      where: {
        sourceNoteId: { in: Array.from(noteIdSet) },
        targetNoteId: { in: Array.from(noteIdSet) },
      },
    });

    let edges = links.map((l) => ({ source: l.sourceNoteId, target: l.targetNoteId }));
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
        tags: n.tags.map((nt) => nt.tag.name),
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

    const notes = await this.prisma.note.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        ...(tagFilter
          ? {
              tags: {
                some: {
                  tag: { name: tagFilter },
                },
              },
            }
          : {}),
      },
      include: { tags: { include: { tag: true } }, shares: true },
      orderBy: { updatedAt: 'desc' },
    });

    const mapped = notes.map(mapNote);
    if (!query) return mapped;

    return mapped.filter((n) => {
      const titleLower = n.title.toLowerCase();
      const titleAscii = stripVietnameseDiacritics(n.title);
      if (n.isEncrypted) {
        return titleLower.includes(query) || titleAscii.includes(queryAscii);
      }
      return (
        titleLower.includes(query) ||
        titleAscii.includes(queryAscii) ||
        n.plainText.toLowerCase().includes(query) ||
        stripVietnameseDiacritics(n.plainText).includes(queryAscii) ||
        n.tags.some((t) => t.includes(query) || stripVietnameseDiacritics(t).includes(queryAscii))
      );
    });
  }

  // Sharing & Public Links
  async getPublicNoteByToken(token: string): Promise<PublicNotePayload | null> {
    const share = await this.prisma.noteShare.findUnique({
      where: { publicToken: token },
      include: { note: { include: { tags: { include: { tag: true } } } } },
    });
    if (!share || isExpiredDate(share.expiresAt)) return null;
    if (share.note.deletedAt || share.note.isEncrypted) return null;

    return {
      id: share.note.id,
      title: share.note.title,
      blocks: parseBlocks(share.note.contentBlocks),
      tags: share.note.tags.map((nt) => nt.tag.name),
      updatedAt: share.note.updatedAt.toISOString(),
    };
  }

  async setPublicShare(
    noteId: string,
    enabled: boolean,
    expiresAt?: string | null
  ): Promise<{ publicToken: string | null; expiresAt: string | null }> {
    const existing = await this.prisma.noteShare.findFirst({
      where: { noteId, sharedWithUserId: null },
    });

    if (!enabled) {
      if (existing) {
        await this.prisma.noteShare.delete({ where: { id: existing.id } });
      }
      return { publicToken: null, expiresAt: null };
    }

    const token = existing?.publicToken || crypto.randomBytes(12).toString('hex');
    const expDate = expiresAt ? new Date(expiresAt) : null;

    if (existing) {
      await this.prisma.noteShare.update({
        where: { id: existing.id },
        data: { publicToken: token, expiresAt: expDate },
      });
    } else {
      await this.prisma.noteShare.create({
        data: {
          noteId,
          sharedWithUserId: null,
          publicToken: token,
          permission: 'VIEW',
          expiresAt: expDate,
        },
      });
    }

    return { publicToken: token, expiresAt: expDate ? expDate.toISOString() : null };
  }

  async upsertUserNoteShare(input: {
    noteId: string;
    sharedWithUserId: string;
    permission: SharePermission;
    expiresAt?: string | null;
  }): Promise<NoteShareDTO> {
    const existing = await this.prisma.noteShare.findFirst({
      where: { noteId: input.noteId, sharedWithUserId: input.sharedWithUserId },
    });
    const expDate = input.expiresAt ? new Date(input.expiresAt) : null;
    const user = await this.prisma.user.findUnique({
      where: { id: input.sharedWithUserId },
      select: { email: true },
    });

    const record = existing
      ? await this.prisma.noteShare.update({
          where: { id: existing.id },
          data: { permission: input.permission, expiresAt: expDate },
        })
      : await this.prisma.noteShare.create({
          data: {
            noteId: input.noteId,
            sharedWithUserId: input.sharedWithUserId,
            permission: input.permission,
            expiresAt: expDate,
          },
        });

    return {
      id: record.id,
      noteId: record.noteId,
      sharedWithUserId: record.sharedWithUserId,
      sharedWithEmail: user?.email ?? null,
      publicToken: record.publicToken,
      permission: record.permission,
      expiresAt: record.expiresAt ? record.expiresAt.toISOString() : null,
    };
  }

  async listNoteShares(noteId: string): Promise<NoteShareDTO[]> {
    const shares = await this.prisma.noteShare.findMany({ where: { noteId } });
    const userIds = shares.map((s) => s.sharedWithUserId).filter((id): id is string => Boolean(id));
    const users =
      userIds.length > 0
        ? await this.prisma.user.findMany({
            where: { id: { in: userIds } },
            select: { id: true, email: true },
          })
        : [];
    const emailMap = new Map(users.map((u) => [u.id, u.email]));

    return shares.map((s) => ({
      id: s.id,
      noteId: s.noteId,
      sharedWithUserId: s.sharedWithUserId,
      sharedWithEmail: s.sharedWithUserId ? (emailMap.get(s.sharedWithUserId) ?? null) : null,
      publicToken: s.publicToken,
      permission: s.permission,
      expiresAt: s.expiresAt ? s.expiresAt.toISOString() : null,
    }));
  }

  async deleteNoteShare(noteId: string, shareId: string): Promise<boolean> {
    const res = await this.prisma.noteShare.deleteMany({
      where: { id: shareId, noteId },
    });
    return res.count > 0;
  }

  async getUserNoteSharePermission(
    noteId: string,
    userId: string
  ): Promise<SharePermission | null> {
    const share = await this.prisma.noteShare.findFirst({
      where: { noteId, sharedWithUserId: userId },
    });
    if (!share || isExpiredDate(share.expiresAt)) return null;
    return share.permission;
  }

  // Version History
  async listNoteVersions(noteId: string): Promise<NoteVersionDTO[]> {
    const versions = await this.prisma.noteVersion.findMany({
      where: { noteId },
      orderBy: { createdAt: 'desc' },
    });
    return versions.map((v) => {
      const snap = (v.snapshotContent ?? {}) as { title?: string; blocks?: NoteBlock[] };
      return {
        id: v.id,
        noteId: v.noteId,
        editedBy: v.editedBy,
        title: typeof snap.title === 'string' ? snap.title : 'Untitled',
        blocks: Array.isArray(snap.blocks) ? snap.blocks : [],
        createdAt: v.createdAt.toISOString(),
      };
    });
  }

  async restoreNoteVersion(
    noteId: string,
    versionId: string,
    actorId: string
  ): Promise<NoteDTO | null> {
    const existing = await this.prisma.note.findUnique({ where: { id: noteId } });
    const version = await this.prisma.noteVersion.findFirst({
      where: { id: versionId, noteId },
    });
    if (!existing || !version || existing.isEncrypted) return null;

    const snap = (version.snapshotContent ?? {}) as { title?: string; blocks?: NoteBlock[] };
    const restoredTitle = typeof snap.title === 'string' ? snap.title : existing.title;
    const restoredBlocks = Array.isArray(snap.blocks) ? snap.blocks : [];

    return this.prisma.$transaction(async (tx) => {
      await this.createVersionSnapshot(tx, existing, actorId);
      const doc = createYjsDoc();
      writeBlocksToYDoc(doc, restoredBlocks);
      const updated = await tx.note.update({
        where: { id: noteId },
        data: {
          title: restoredTitle,
          contentBlocks: restoredBlocks as unknown as Prisma.InputJsonValue,
          plainText: blocksToPlainText(restoredBlocks),
          yjsState: toPrismaBytes(Y.encodeStateAsUpdate(doc)),
          deletedAt: null,
          version: { increment: 1 },
        },
      });
      await this.rebuildNoteLinks(tx, updated);
      const full = await tx.note.findUniqueOrThrow({
        where: { id: noteId },
        include: { tags: { include: { tag: true } }, shares: true },
      });
      return mapNote(full);
    });
  }

  // Attachments & Quota
  async createAttachment(input: {
    id: string;
    noteId: string;
    fileName: string;
    mimeType: string;
    fileSize: number;
    storageKey: string;
  }): Promise<AttachmentDTO> {
    const att = await this.prisma.attachment.create({
      data: {
        id: input.id,
        noteId: input.noteId,
        fileName: input.fileName,
        mimeType: input.mimeType,
        fileSize: BigInt(input.fileSize),
        storageKey: input.storageKey,
        status: 'PENDING',
      },
    });
    return mapAttachment(att);
  }

  async findAttachmentById(attachmentId: string): Promise<AttachmentDTO | null> {
    const att = await this.prisma.attachment.findUnique({
      where: { id: attachmentId },
      select: {
        id: true,
        noteId: true,
        fileName: true,
        mimeType: true,
        fileSize: true,
        storageKey: true,
        status: true,
        createdAt: true,
      },
    });
    return att ? mapAttachment(att) : null;
  }

  async saveAttachmentData(attachmentId: string, data: Uint8Array): Promise<void> {
    await this.prisma.attachment.update({
      where: { id: attachmentId },
      data: { fileData: toPrismaBytes(data) },
    });
  }

  async getAttachmentData(attachmentId: string): Promise<Buffer | null> {
    const row = await this.prisma.attachment.findUnique({
      where: { id: attachmentId },
      select: { fileData: true },
    });
    return row?.fileData ? Buffer.from(row.fileData) : null;
  }

  async listNoteAttachments(noteId: string): Promise<AttachmentDTO[]> {
    const list = await this.prisma.attachment.findMany({
      where: { noteId, status: { not: 'ORPHANED' } },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        noteId: true,
        fileName: true,
        mimeType: true,
        fileSize: true,
        storageKey: true,
        status: true,
        createdAt: true,
      },
    });
    return list.map(mapAttachment);
  }

  async updateAttachmentStatus(
    attachmentId: string,
    status: AttachmentStatus,
    workspaceIdForQuota?: string
  ): Promise<AttachmentDTO | null> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.attachment.findUnique({ where: { id: attachmentId } });
      if (!existing) return null;

      const updated = await tx.attachment.update({
        where: { id: attachmentId },
        data: { status },
      });

      if (workspaceIdForQuota) {
        if (existing.status !== 'ACTIVE' && status === 'ACTIVE') {
          await tx.usageQuota.updateMany({
            where: { workspaceId: workspaceIdForQuota },
            data: { storageBytesUsed: { increment: existing.fileSize } },
          });
        } else if (existing.status === 'ACTIVE' && status !== 'ACTIVE') {
          const q = await tx.usageQuota.findUnique({ where: { workspaceId: workspaceIdForQuota } });
          if (q) {
            const nextVal = q.storageBytesUsed > existing.fileSize ? q.storageBytesUsed - existing.fileSize : BigInt(0);
            await tx.usageQuota.update({
              where: { workspaceId: workspaceIdForQuota },
              data: { storageBytesUsed: nextVal },
            });
          }
        }
      }

      return mapAttachment(updated);
    });
  }

  async deleteAttachment(attachmentId: string, workspaceId: string): Promise<AttachmentDTO | null> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.attachment.findUnique({ where: { id: attachmentId } });
      if (!existing) return null;
      await tx.attachment.delete({ where: { id: attachmentId } });

      if (existing.status === 'ACTIVE') {
        const q = await tx.usageQuota.findUnique({ where: { workspaceId } });
        if (q) {
          const nextVal = q.storageBytesUsed > existing.fileSize ? q.storageBytesUsed - existing.fileSize : BigInt(0);
          await tx.usageQuota.update({
            where: { workspaceId },
            data: { storageBytesUsed: nextVal },
          });
        }
      }
      return mapAttachment(existing);
    });
  }

  async cleanupStaleAttachments(
    workspaceId: string,
    olderThanIso: string
  ): Promise<{ deletedCount: number; freedBytes: number; storageKeys: string[] }> {
    const cutoff = new Date(olderThanIso);
    return this.prisma.$transaction(async (tx) => {
      const stale = await tx.attachment.findMany({
        where: {
          note: { workspaceId },
          status: { in: ['PENDING', 'ORPHANED'] },
          createdAt: { lte: cutoff },
        },
      });
      if (stale.length === 0) {
        return { deletedCount: 0, freedBytes: 0, storageKeys: [] };
      }
      await tx.attachment.deleteMany({
        where: { id: { in: stale.map((a) => a.id) } },
      });
      const freedBytes = stale.reduce((acc, a) => acc + Number(a.fileSize), 0);
      return {
        deletedCount: stale.length,
        freedBytes,
        storageKeys: stale.map((a) => a.storageKey),
      };
    });
  }

  // Quota & Audit Logs
  async getUsageQuota(workspaceId: string): Promise<UsageQuotaDTO | null> {
    const q = await this.prisma.usageQuota.findUnique({ where: { workspaceId } });
    if (!q) return null;
    return {
      workspaceId: q.workspaceId,
      aiTokensUsed: q.aiTokensUsed,
      aiTokensLimit: q.aiTokensLimit,
      storageBytesUsed: Number(q.storageBytesUsed),
      storageLimit: Number(q.storageLimit),
      resetAt: q.resetAt.toISOString(),
    };
  }

  async consumeAiQuota(workspaceId: string, tokensDelta: number): Promise<UsageQuotaDTO | null> {
    const delta = Math.max(0, Math.round(tokensDelta));
    const existing = await this.prisma.usageQuota.findUnique({ where: { workspaceId } });
    if (!existing) return null;
    const updated = await this.prisma.usageQuota.update({
      where: { workspaceId },
      data: { aiTokensUsed: { increment: delta } },
    });
    return {
      workspaceId: updated.workspaceId,
      aiTokensUsed: updated.aiTokensUsed,
      aiTokensLimit: updated.aiTokensLimit,
      storageBytesUsed: Number(updated.storageBytesUsed),
      storageLimit: Number(updated.storageLimit),
      resetAt: updated.resetAt.toISOString(),
    };
  }

  async addAuditLog(entry: Omit<AuditLogDTO, 'id' | 'createdAt'>): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        workspaceId: entry.workspaceId,
        actorId: entry.actorId,
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId,
        ipAddress: entry.ipAddress,
      },
    });
  }

  async listAuditLogs(workspaceId: string, actorId: string, limit = 25): Promise<AuditLogDTO[]> {
    const logs = await this.prisma.auditLog.findMany({
      where: {
        OR: [{ workspaceId }, { actorId }],
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return logs.map((l) => ({
      id: l.id,
      workspaceId: l.workspaceId,
      actorId: l.actorId,
      action: l.action,
      targetType: l.targetType,
      targetId: l.targetId,
      ipAddress: l.ipAddress,
      createdAt: l.createdAt.toISOString(),
    }));
  }

  // Vector Embeddings (PostgreSQL pgvector cosine similarity with strict tenant & E2EE isolation)
  async replaceNoteEmbeddings(
    noteId: string,
    chunks: { chunkIndex: number; chunkContent: string; embedding: number[] }[]
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.noteEmbedding.deleteMany({ where: { noteId } });
      for (const chunk of chunks) {
        const id = crypto.randomUUID();
        const vecLiteral = vectorToPgLiteral(chunk.embedding);
        await tx.$executeRaw`
          INSERT INTO note_embeddings (id, note_id, chunk_index, chunk_content, embedding, updated_at)
          VALUES (${id}, ${noteId}, ${chunk.chunkIndex}, ${chunk.chunkContent}, ${vecLiteral}::vector, NOW())
        `;
      }
    });
  }

  async searchNoteEmbeddings(input: {
    workspaceId: string;
    queryEmbedding: number[];
    topK?: number;
    excludeNoteId?: string;
  }): Promise<AiSourceDTO[]> {
    const topK = input.topK ?? 5;
    const vecLiteral = vectorToPgLiteral(input.queryEmbedding);
    const excludeId = input.excludeNoteId ?? '';

    const rows = await this.prisma.$queryRaw<
      {
        note_id: string;
        title: string;
        chunk_index: number;
        chunk_content: string;
        score: number;
      }[]
    >`
      SELECT
        ne.note_id,
        n.title,
        ne.chunk_index,
        ne.chunk_content,
        (1 - (ne.embedding <=> ${vecLiteral}::vector))::float8 AS score
      FROM note_embeddings ne
      INNER JOIN notes n ON n.id = ne.note_id
      WHERE n.workspace_id = ${input.workspaceId}
        AND n.deleted_at IS NULL
        AND n.is_encrypted = false
        AND (${excludeId} = '' OR n.id <> ${excludeId})
        AND ne.embedding IS NOT NULL
      ORDER BY ne.embedding <=> ${vecLiteral}::vector ASC
      LIMIT ${topK}
    `;

    return rows
      .filter((r) => Number.isFinite(r.score) && r.score > 0)
      .map((r) => ({
        noteId: r.note_id,
        title: r.title,
        score: Number(r.score.toFixed(4)),
        snippet: r.chunk_content.slice(0, 260),
        chunkIndex: r.chunk_index,
      }));
  }
}
