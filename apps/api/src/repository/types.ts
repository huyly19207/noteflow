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
  UserDTO,
  WorkspaceDTO,
  WorkspaceMemberDTO,
  WorkspaceRole,
  WorkspaceType,
} from '@note/shared-types';

export interface StoredUser extends UserDTO {
  passwordHash: string;
  totpSecret?: string | null;
  totpLastStep?: number | null;
  totpBackupCodes?: string[] | null;
}

export interface StoredNote extends NoteDTO {
  yjsStateBase64: string | null;
}

export interface RefreshTokenRecord {
  jti: string;
  familyId: string;
  userId: string;
  used: boolean;
  revoked: boolean;
  expiresAt: string;
}

export interface PublicNotePayload {
  id: string;
  title: string;
  blocks: NoteBlock[];
  tags: string[];
  updatedAt: string;
}

export interface StorageRepository {
  readonly driverName: 'prisma' | 'json';

  init(): Promise<void>;
  close(): Promise<void>;

  // Auth & Users
  findUserByEmail(email: string): Promise<StoredUser | null>;
  findUserById(userId: string): Promise<StoredUser | null>;
  setUserTotpSecret(
    userId: string,
    totpSecret: string | null,
    options?: { totpLastStep?: number | null; totpBackupCodes?: string[] | null }
  ): Promise<void>;
  updateUserTotpState(
    userId: string,
    patch: { totpLastStep?: number | null; totpBackupCodes?: string[] | null }
  ): Promise<void>;
  createUserWithPersonalWorkspace(input: {
    email: string;
    passwordHash: string;
    fullName: string;
  }): Promise<{ user: StoredUser; workspaceId: string }>;

  createRefreshToken(record: RefreshTokenRecord): Promise<void>;
  findRefreshToken(jti: string): Promise<RefreshTokenRecord | null>;
  markRefreshTokenUsed(jti: string): Promise<void>;
  revokeRefreshTokenFamily(familyId: string): Promise<void>;
  revokeAllUserRefreshTokens(userId: string): Promise<void>;

  // Workspaces & RBAC
  getUserWorkspaces(userId: string): Promise<WorkspaceDTO[]>;
  getWorkspaceMember(workspaceId: string, userId: string): Promise<{ role: WorkspaceRole } | null>;
  createWorkspace(input: {
    name: string;
    type: WorkspaceType;
    ownerId: string;
  }): Promise<WorkspaceDTO>;
  listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMemberDTO[]>;
  upsertWorkspaceMember(input: {
    workspaceId: string;
    userId: string;
    role: WorkspaceRole;
  }): Promise<WorkspaceMemberDTO>;
  removeWorkspaceMember(workspaceId: string, userId: string): Promise<void>;

  // Workspace Data & Folders
  getWorkspaceData(workspaceId: string): Promise<{
    folders: FolderDTO[];
    notes: NoteDTO[];
  }>;
  findFolderById(folderId: string): Promise<FolderDTO | null>;
  createFolder(input: {
    id?: string;
    workspaceId: string;
    parentId?: string | null;
    name: string;
    icon?: string | null;
    color?: string | null;
  }): Promise<FolderDTO>;
  updateFolder(
    folderId: string,
    patch: { name?: string; color?: string | null; deletedAt?: string | null }
  ): Promise<FolderDTO | null>;
  deleteFolder(folderId: string, permanent: boolean): Promise<{ ok: boolean; folder?: FolderDTO }>;
  emptyTrashedFolders(workspaceId: string): Promise<number>;

  // Notes & Content
  findNoteById(noteId: string): Promise<StoredNote | null>;
  createNote(input: {
    id?: string;
    workspaceId: string;
    folderId?: string | null;
    authorId: string;
    title: string;
    blocks?: NoteBlock[];
    tags?: string[];
    isEncrypted?: boolean;
    encryptedPayload?: string | null;
  }): Promise<NoteDTO>;
  updateNoteMetadata(
    noteId: string,
    patch: {
      title?: string;
      folderId?: string | null;
      isPinned?: boolean;
      isArchived?: boolean;
      tags?: string[];
      deletedAt?: string | null;
    }
  ): Promise<NoteDTO | null>;
  saveNoteContent(
    noteId: string,
    actorId: string,
    payload: {
      title?: string;
      blocks?: NoteBlock[];
      yjsStateBase64?: string | null;
      encryptedPayload?: string | null;
    }
  ): Promise<NoteDTO | null>;
  deleteNote(noteId: string, permanent: boolean): Promise<{ ok: boolean; note?: NoteDTO }>;

  // Offline Metadata Delta Sync
  applyMetadataSyncBatch(input: {
    workspaceId: string;
    actorId: string;
    mutations: MetadataMutation[];
  }): Promise<{
    appliedMutationIds: string[];
    folders: FolderDTO[];
    notes: NoteDTO[];
  }>;

  // Backlinks, Graph & Search
  getBacklinks(noteId: string, workspaceId: string): Promise<BacklinkItemDTO[]>;
  getWorkspaceGraph(workspaceId: string, centerNoteId?: string | null): Promise<GraphResponseDTO>;
  searchNotes(workspaceId: string, q: string, tag?: string): Promise<NoteDTO[]>;

  // Sharing & Public Links
  getPublicNoteByToken(token: string): Promise<PublicNotePayload | null>;
  setPublicShare(
    noteId: string,
    enabled: boolean,
    expiresAt?: string | null
  ): Promise<{ publicToken: string | null; expiresAt: string | null }>;
  upsertUserNoteShare(input: {
    noteId: string;
    sharedWithUserId: string;
    permission: SharePermission;
    expiresAt?: string | null;
  }): Promise<NoteShareDTO>;
  listNoteShares(noteId: string): Promise<NoteShareDTO[]>;
  deleteNoteShare(noteId: string, shareId: string): Promise<boolean>;
  getUserNoteSharePermission(noteId: string, userId: string): Promise<SharePermission | null>;

  // Version History
  listNoteVersions(noteId: string): Promise<NoteVersionDTO[]>;
  restoreNoteVersion(noteId: string, versionId: string, actorId: string): Promise<NoteDTO | null>;

  // Attachments & Quota
  createAttachment(input: {
    id: string;
    noteId: string;
    fileName: string;
    mimeType: string;
    fileSize: number;
    storageKey: string;
  }): Promise<AttachmentDTO>;
  findAttachmentById(attachmentId: string): Promise<AttachmentDTO | null>;
  saveAttachmentData(attachmentId: string, data: Uint8Array): Promise<void>;
  getAttachmentData(attachmentId: string): Promise<Buffer | null>;
  listNoteAttachments(noteId: string): Promise<AttachmentDTO[]>;
  updateAttachmentStatus(
    attachmentId: string,
    status: AttachmentStatus,
    workspaceIdForQuota?: string
  ): Promise<AttachmentDTO | null>;
  deleteAttachment(attachmentId: string, workspaceId: string): Promise<AttachmentDTO | null>;
  cleanupStaleAttachments(
    workspaceId: string,
    olderThanIso: string
  ): Promise<{ deletedCount: number; freedBytes: number; storageKeys: string[] }>;

  // Security Audit Logs & Quota
  getUsageQuota(workspaceId: string): Promise<UsageQuotaDTO | null>;
  consumeAiQuota(workspaceId: string, tokensDelta: number): Promise<UsageQuotaDTO | null>;
  addAuditLog(entry: Omit<AuditLogDTO, 'id' | 'createdAt'>): Promise<void>;
  listAuditLogs(workspaceId: string, actorId: string, limit?: number): Promise<AuditLogDTO[]>;

  // Vector Embeddings (pgvector RAG & Semantic Search)
  replaceNoteEmbeddings(
    noteId: string,
    chunks: { chunkIndex: number; chunkContent: string; embedding: number[] }[]
  ): Promise<void>;
  searchNoteEmbeddings(input: {
    workspaceId: string;
    queryEmbedding: number[];
    topK?: number;
    excludeNoteId?: string;
  }): Promise<AiSourceDTO[]>;
}
