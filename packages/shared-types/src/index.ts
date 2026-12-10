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
  'toggle',
  'table',
  'mermaid',
  'image',
  'whiteboard',
  'diagram',
]);
export type BlockType = z.infer<typeof BlockTypeSchema>;

export type DiagramNodeShape = string;

export type DiagramMarkerType = 'arrow' | 'triangle' | 'diamond' | 'crow' | 'none';

export interface DiagramNode {
  id: string;
  shape: DiagramNodeShape;
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  /** Optional multi-line body (e.g. UML Class fields/methods or ERD Table columns) */
  details?: string;
  fill: string;
  stroke: string;
  fontSize?: number;
}

export interface DiagramEdge {
  id: string;
  sourceId: string;
  targetId: string;
  label?: string;
  style?: 'solid' | 'dashed';
  curved?: boolean;
  color?: string;
  markerEnd?: DiagramMarkerType;
}

export interface DiagramSceneData {
  version: 1;
  showGrid: boolean;
  snapToGrid: boolean;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
}

export type WhiteboardPaperPattern = 'blank' | 'dots' | 'grid' | 'ruled';
export type WhiteboardToolType =
  | 'pen'
  | 'pencil'
  | 'highlighter'
  | 'line'
  | 'rect'
  | 'ellipse'
  | 'arrow'
  | 'fill'
  | 'eraser';

export interface WhiteboardPoint {
  x: number;
  y: number;
  p?: number; // stylus pressure 0..1
}

export interface WhiteboardStroke {
  id: string;
  tool: Exclude<WhiteboardToolType, 'eraser'>;
  /** 'adaptive' swaps black <-> white automatically with light/dark theme; otherwise hex color */
  color: string;
  size: number;
  opacity?: number;
  filled?: boolean;
  points: WhiteboardPoint[];
}

export interface WhiteboardSceneData {
  version: 1;
  paper: WhiteboardPaperPattern;
  strokes: WhiteboardStroke[];
}

export const NoteBlockSchema = z.object({
  id: z.string().min(1),
  type: BlockTypeSchema,
  content: z.string(),
  checked: z.boolean().optional(),
  language: z.string().optional(),
  details: z.string().optional(),
  collapsed: z.boolean().optional(),
  rows: z.array(z.array(z.string())).optional(),
  url: z.string().optional(),
  caption: z.string().optional(),
});
export type NoteBlock = z.infer<typeof NoteBlockSchema>;

export interface UserDTO {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  totpEnabled?: boolean;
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

export interface WorkspaceMemberDTO {
  workspaceId: string;
  userId: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  role: WorkspaceRole;
}

export interface NoteVersionDTO {
  id: string;
  noteId: string;
  editedBy: string;
  title: string;
  blocks: NoteBlock[];
  createdAt: string;
}

export interface NoteShareDTO {
  id: string;
  noteId: string;
  sharedWithUserId: string | null;
  sharedWithEmail?: string | null;
  publicToken: string | null;
  permission: SharePermission;
  expiresAt: string | null;
}

export const AttachmentStatusSchema = z.enum(['PENDING', 'ACTIVE', 'ORPHANED']);
export type AttachmentStatus = z.infer<typeof AttachmentStatusSchema>;

export interface AttachmentDTO {
  id: string;
  noteId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  storageKey: string;
  status: AttachmentStatus;
  createdAt: string;
}

export const LoginSchema = z.object({
  email: z.string().email('Email không hợp lệ'),
  password: z.string().min(8, 'Mật khẩu tối thiểu 8 ký tự'),
  totpCode: z
    .string()
    .trim()
    .regex(/^(\d{6}|[A-Za-z2-7]{4}-?[A-Za-z2-7]{4})$/, 'Mã 2FA phải gồm 6 chữ số hoặc mã dự phòng XXXX-XXXX')
    .optional(),
  backupCode: z
    .string()
    .trim()
    .regex(/^[A-Za-z2-7]{4}-?[A-Za-z2-7]{4}$/, 'Mã dự phòng 2FA phải theo định dạng XXXX-XXXX')
    .optional(),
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

export const CreateWorkspaceSchema = z.object({
  name: z.string().trim().min(2, 'Tên Workspace tối thiểu 2 ký tự').max(80),
  type: WorkspaceTypeSchema.default('TEAM'),
});

export const InviteWorkspaceMemberSchema = z.object({
  email: z.string().email('Email thành viên không hợp lệ'),
  role: z.enum(['ADMIN', 'MEMBER']).default('MEMBER'),
});

export const UpdateWorkspaceMemberRoleSchema = z.object({
  role: WorkspaceRoleSchema,
});

export const ShareNoteSchema = z.object({
  enabled: z.boolean().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  sharedWithEmail: z.string().email('Email người nhận không hợp lệ').optional(),
  permission: SharePermissionSchema.optional(),
});

export const RequestAttachmentUploadSchema = z.object({
  noteId: z.string().min(1),
  fileName: z.string().trim().min(1).max(180),
  mimeType: z.string().trim().min(3).max(120),
  fileSize: z.number().int().positive().max(25 * 1024 * 1024, 'Kích thước tệp tối đa 25MB'),
});

export interface AiSourceDTO {
  noteId: string;
  title: string;
  score: number;
  snippet: string;
  chunkIndex: number;
}

export interface NoteSuggestionsDTO {
  suggestedTags: string[];
  relatedNotes: { noteId: string; title: string; score: number }[];
}

export const AiAskSchema = z.object({
  workspaceId: z.string().min(1),
  question: z.string().trim().min(2, 'Câu hỏi quá ngắn').max(2000),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(4000),
      })
    )
    .max(10)
    .optional(),
  topK: z.number().int().min(1).max(10).optional(),
});

export const AiTransformActionSchema = z.enum([
  'summarize',
  'action_items',
  'improve',
  'suggest_tags',
]);
export type AiTransformAction = z.infer<typeof AiTransformActionSchema>;

export const AiTransformSchema = z.object({
  workspaceId: z.string().min(1),
  noteId: z.string().optional(),
  text: z.string().max(20000).optional(),
  action: AiTransformActionSchema,
});

export const ImportMarkdownSchema = z.object({
  folderId: z.string().nullable().optional(),
  files: z
    .array(
      z.object({
        fileName: z.string().trim().min(1).max(180),
        content: z.string().max(500_000),
      })
    )
    .min(1)
    .max(50),
});
