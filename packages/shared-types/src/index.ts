import { z } from 'zod';

export const WorkspaceRoleSchema = z.enum(['OWNER', 'ADMIN', 'MEMBER']);
export type WorkspaceRole = z.infer<typeof WorkspaceRoleSchema>;

export const SharePermissionSchema = z.enum(['VIEW', 'COMMENT', 'EDIT']);
export type SharePermission = z.infer<typeof SharePermissionSchema>;

export const WorkspaceTypeSchema = z.enum(['PERSONAL', 'TEAM']);
export type WorkspaceType = z.infer<typeof WorkspaceTypeSchema>;

export const BlockTypeSchema = z.enum([
  'paragraph',
  'heading1',
  'heading2',
  'heading3',
  'todo',
  'bullet',
  'quote',
  'callout',
  'code',
  'math',
  'divider',
]);
export type BlockType = z.infer<typeof BlockTypeSchema>;

export const NoteBlockSchema = z.object({
  id: z.string().min(1),
  type: BlockTypeSchema,
  content: z.string(),
  checked: z.boolean().optional(),
  language: z.string().optional(),
});
export type NoteBlock = z.infer<typeof NoteBlockSchema>;

export interface UserDTO {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  createdAt: string;
}

export interface WorkspaceDTO {
  id: string;
  name: string;
  type: WorkspaceType;
  ownerId: string;
  role: WorkspaceRole;
  createdAt: string;
}

export interface FolderDTO {
  id: string;
  workspaceId: string;
  parentId: string | null;
  name: string;
  icon: string | null;
  color?: string | null;
  sortOrder: number;
  version: number;
  deletedAt: string | null;
  updatedAt: string;
}

export interface NoteDTO {
  id: string;
  workspaceId: string;
  folderId: string | null;
  authorId: string;
  title: string;
  blocks: NoteBlock[];
  plainText: string;
  tags: string[];
  isEncrypted: boolean;
  encryptedPayload?: string | null;
  isPinned: boolean;
  isArchived: boolean;
  publicToken: string | null;
  version: number;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BacklinkItemDTO {
  sourceNoteId: string;
  title: string;
  snippet: string;
  updatedAt: string;
}

export interface GraphNodeDTO {
  id: string;
  title: string;
  folderId: string | null;
  tags: string[];
  linkCount: number;
  isEncrypted: boolean;
}

export interface GraphEdgeDTO {
  source: string;
  target: string;
}

export interface GraphResponseDTO {
  nodes: GraphNodeDTO[];
  edges: GraphEdgeDTO[];
}

export interface AuditLogDTO {
  id: string;
  workspaceId: string | null;
  actorId: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  ipAddress: string | null;
  createdAt: string;
}

export interface UsageQuotaDTO {
  workspaceId: string;
  aiTokensUsed: number;
  aiTokensLimit: number;
  storageBytesUsed: number;
  storageLimit: number;
  resetAt: string;
}

export const LoginSchema = z.object({
  email: z.string().email('Email không hợp lệ'),
  password: z.string().min(8, 'Mật khẩu tối thiểu 8 ký tự'),
});

export const RegisterSchema = z.object({
  email: z.string().email('Email không hợp lệ'),
  password: z
    .string()
    .min(8, 'Mật khẩu tối thiểu 8 ký tự')
    .regex(/[A-Z]/, 'Mật khẩu cần ít nhất 1 chữ hoa')
    .regex(/[0-9]/, 'Mật khẩu cần ít nhất 1 chữ số'),
  fullName: z.string().min(2, 'Tên tối thiểu 2 ký tự').max(80),
});

export const CreateNoteSchema = z.object({
  id: z.string().uuid().optional(),
  workspaceId: z.string().min(1),
  folderId: z.string().nullable().optional(),
  title: z.string().max(200).default('Ghi chú mới'),
  blocks: z.array(NoteBlockSchema).optional(),
  tags: z.array(z.string().max(40)).optional(),
  isEncrypted: z.boolean().optional(),
  encryptedPayload: z.string().nullable().optional(),
});

export const UpdateNoteMetadataSchema = z.object({
  title: z.string().max(200).optional(),
  folderId: z.string().nullable().optional(),
  isPinned: z.boolean().optional(),
  isArchived: z.boolean().optional(),
  tags: z.array(z.string().max(40)).optional(),
  deletedAt: z.string().nullable().optional(),
});

export const CreateFolderSchema = z.object({
  id: z.string().uuid().optional(),
  workspaceId: z.string().min(1),
  parentId: z.string().nullable().optional(),
  name: z.string().min(1).max(80),
  icon: z.string().max(10).nullable().optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Mã màu hex không hợp lệ')
    .nullable()
    .optional(),
});

export const MetadataMutationSchema = z.object({
  clientMutationId: z.string().min(1),
  entityType: z.enum(['note', 'folder']),
  operation: z.enum(['upsert', 'delete']),
  entityId: z.string().min(1),
  workspaceId: z.string().min(1),
  clientTimestamp: z.string(),
  payload: z.record(z.unknown()),
});
export type MetadataMutation = z.infer<typeof MetadataMutationSchema>;

export const SyncMetadataBatchSchema = z.object({
  workspaceId: z.string().min(1),
  lastSyncedAt: z.string().nullable().optional(),
  mutations: z.array(MetadataMutationSchema).max(200),
});
