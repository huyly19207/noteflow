import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AuditLogDTO,
  FolderDTO,
  NoteBlock,
  NoteDTO,
  UsageQuotaDTO,
  UserDTO,
  WorkspaceDTO,
  WorkspaceRole,
} from '@note/shared-types';
import { blocksToPlainText, extractInlineTags, extractWikiLinks } from '@note/editor-core';
import { createYjsDoc, uint8ArrayToBase64, writeBlocksToYDoc } from '@note/sync-engine';
import * as Y from 'yjs';
import { hashPassword } from './security.js';

export interface StoredUser extends UserDTO {
  passwordHash: string;
}

export interface StoredWorkspaceMember {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
}

export interface StoredNote extends NoteDTO {
  yjsStateBase64: string | null;
}

export interface StoredNoteLink {
  sourceNoteId: string;
  targetNoteId: string;
  anchorText: string | null;
}

export interface RefreshTokenRecord {
  jti: string;
  familyId: string;
  userId: string;
  used: boolean;
  revoked: boolean;
}

export interface DatabaseState {
  users: StoredUser[];
  workspaces: Omit<WorkspaceDTO, 'role'>[];
  members: StoredWorkspaceMember[];
  folders: FolderDTO[];
  notes: StoredNote[];
  noteLinks: StoredNoteLink[];
  quotas: UsageQuotaDTO[];
  auditLogs: AuditLogDTO[];
  refreshTokens: RefreshTokenRecord[];
  processedMutationIds: string[];
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');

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
}): StoredNote {
  const now = new Date().toISOString();
  const plainText = blocksToPlainText(params.blocks);
  const inlineTags = extractInlineTags(plainText);
  const mergedTags = Array.from(new Set([...params.tags, ...inlineTags]));
  const doc = createYjsDoc();
  writeBlocksToYDoc(doc, params.blocks);
  const yjsStateBase64 = uint8ArrayToBase64(Y.encodeStateAsUpdate(doc));

  return {
    id: params.id,
    workspaceId: params.workspaceId,
    folderId: params.folderId,
    authorId: params.authorId,
    title: params.title,
    blocks: params.blocks,
    plainText,
    tags: mergedTags,
    isEncrypted: params.isEncrypted ?? false,
    encryptedPayload: null,
    isPinned: params.isPinned ?? false,
    isArchived: false,
    publicToken: null,
    version: 1,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
    yjsStateBase64,
  };
}

function createInitialSeed(): DatabaseState {
  const now = new Date().toISOString();
  const demoUserId = 'user-demo-1';
  const wsPersonalId = 'ws-personal-1';
  const wsTeamId = 'ws-team-1';

  const folderArchId = 'folder-arch-1';
  const folderPlanId = 'folder-plan-1';
  const folderAiId = 'folder-ai-1';

  const notes: StoredNote[] = [
    makeNoteRecord({
      id: 'note-welcome',
      workspaceId: wsPersonalId,
      folderId: folderPlanId,
      authorId: demoUserId,
      title: 'Chào mừng đến với NoteFlow (Second Brain)',
      isPinned: true,
      tags: ['huong-dan', 'second-brain'],
      blocks: [
        {
          id: 'b1',
          type: 'callout',
          content:
            'NoteFlow kết hợp Block Editor của Notion (gõ "/" để chèn khối) và Quản lý tri thức của Obsidian (gõ "[[" để tạo Backlinks & Graph View).',
        },
        {
          id: 'b2',
          type: 'heading2',
          content: 'Mạng lưới Tri thức liên kết',
        },
        {
          id: 'b3',
          type: 'paragraph',
          content:
            'Bạn có thể khám phá [[Kiến trúc Hệ thống & Sync CRDT]], xem cách hoạt động của [[Bảo mật Đa lớp & E2EE Vault]], hoặc thử hỏi đáp với [[Trợ lý AI RAG & pgvector]] ở thanh bên phải.',
        },
        {
          id: 'b4',
          type: 'todo',
          content: 'Thử mở Graph View (Ctrl+G) để xem mạng lưới các ghi chú',
          checked: false,
        },
        {
          id: 'b5',
          type: 'todo',
          content: 'Thử bật chế độ Offline Mode trên thanh trên để test lưu cục bộ',
          checked: false,
        },
      ],
    }),
    makeNoteRecord({
      id: 'note-arch',
      workspaceId: wsPersonalId,
      folderId: folderArchId,
      authorId: demoUserId,
      title: 'Kiến trúc Hệ thống & Sync CRDT',
      tags: ['kien-truc', 'crdt', 'offline-first'],
      blocks: [
        {
          id: 'ba1',
          type: 'heading2',
          content: 'Offline-first với Yjs CRDT',
        },
        {
          id: 'ba2',
          type: 'paragraph',
          content:
            'Mọi chỉnh sửa nội dung được lưu ngay vào IndexedDB/SQLite và hợp nhất không xung đột qua [[Giao thức Đồng bộ WebSocket]]. Kết hợp với [[Bảo mật Đa lớp & E2EE Vault]] để giữ an toàn dữ liệu.',
        },
        {
          id: 'ba3',
          type: 'code',
          language: 'typescript',
          content:
            "import * as Y from 'yjs';\nconst doc = new Y.Doc();\nconst blocks = doc.getArray('blocks');",
        },
        {
          id: 'ba4',
          type: 'math',
          content: 'Latency_{local} < 16ms, \\quad Convergence(A \\cup B) = Convergence(B \\cup A)',
        },
      ],
    }),
    makeNoteRecord({
      id: 'note-security',
      workspaceId: wsPersonalId,
      folderId: folderArchId,
      authorId: demoUserId,
      title: 'Bảo mật Đa lớp & E2EE Vault',
      tags: ['bao-mat', 'e2ee', 'zero-trust'],
      blocks: [
        {
          id: 'bs1',
          type: 'heading2',
          content: 'Phòng thủ Nhiều lớp (Defense-in-Depth)',
        },
        {
          id: 'bs2',
          type: 'bullet',
          content: 'Refresh Token Rotation + Reuse Detection tự động thu hồi phiên nếu bị đánh cắp.',
        },
        {
          id: 'bs3',
          type: 'bullet',
          content: 'Chống Stored XSS, chặn SSRF khi Export PDF và lọc quyền trên từng Backlink.',
        },
        {
          id: 'bs4',
          type: 'paragraph',
          content:
            'Ghi chú nhạy cảm bật chế độ E2EE Vault sẽ mã hóa AES-256-GCM tại trình duyệt và không gửi sang [[Trợ lý AI RAG & pgvector]].',
        },
      ],
    }),
    makeNoteRecord({
      id: 'note-ai',
      workspaceId: wsPersonalId,
      folderId: folderAiId,
      authorId: demoUserId,
      title: 'Trợ lý AI RAG & pgvector',
      tags: ['ai', 'rag', 'pgvector'],
      blocks: [
        {
          id: 'bai1',
          type: 'paragraph',
          content:
            'Pipeline RAG cắt nhỏ ghi chú (500 tokens), tạo vector embedding và lưu vào PostgreSQL pgvector. Khi người dùng hỏi, hệ thống luôn kiểm tra quyền truy cập và bỏ qua các ghi chú thuộc [[Bảo mật Đa lớp & E2EE Vault]].',
        },
        {
          id: 'bai2',
          type: 'quote',
          content: 'Mọi câu trả lời AI đều phải đính kèm trích dẫn [[Tên ghi chú]] để kiểm chứng.',
        },
      ],
    }),
    makeNoteRecord({
      id: 'note-ws-protocol',
      workspaceId: wsPersonalId,
      folderId: folderArchId,
      authorId: demoUserId,
      title: 'Giao thức Đồng bộ WebSocket',
      tags: ['backend', 'websocket'],
      blocks: [
        {
          id: 'bw1',
          type: 'paragraph',
          content:
            'Sử dụng khung nhị phân y-protocols chuẩn cho [[Kiến trúc Hệ thống & Sync CRDT]]. Giới hạn frame 1MB và xác thực JWT ngay lúc handshake.',
        },
      ],
    }),
    makeNoteRecord({
      id: 'note-team-roadmap',
      workspaceId: wsTeamId,
      folderId: null,
      authorId: demoUserId,
      title: 'Lộ trình Ra mắt MVP Nhóm',
      isPinned: true,
      tags: ['roadmap', 'team'],
      blocks: [
        {
          id: 'bt1',
          type: 'heading2',
          content: 'Mục tiêu Quý 4',
        },
        {
          id: 'bt2',
          type: 'todo',
          content: 'Hoàn thiện Web App + API Demo',
          checked: true,
        },
        {
          id: 'bt3',
          type: 'todo',
          content: 'Kiểm thử bộ gõ tiếng Việt IME trên React Native Mobile',
          checked: false,
        },
      ],
    }),
  ];

  const state: DatabaseState = {
    users: [
      {
        id: demoUserId,
        email: 'demo@noteflow.app',
        passwordHash: hashPassword('Demo@123456'),
        fullName: 'Kỹ sư Demo',
        avatarUrl: null,
        createdAt: now,
      },
    ],
    workspaces: [
      {
        id: wsPersonalId,
        name: 'Second Brain Cá nhân',
        type: 'PERSONAL',
        ownerId: demoUserId,
        createdAt: now,
      },
      {
        id: wsTeamId,
        name: 'Dự án NoteFlow Team',
        type: 'TEAM',
        ownerId: demoUserId,
        createdAt: now,
      },
    ],
    members: [
      { workspaceId: wsPersonalId, userId: demoUserId, role: 'OWNER' },
      { workspaceId: wsTeamId, userId: demoUserId, role: 'OWNER' },
    ],
    folders: [
      {
        id: folderPlanId,
        workspaceId: wsPersonalId,
        parentId: null,
        name: 'Kế hoạch & Hướng dẫn',
        icon: null,
        sortOrder: 0,
        version: 1,
        deletedAt: null,
        updatedAt: now,
      },
      {
        id: folderArchId,
        workspaceId: wsPersonalId,
        parentId: null,
        name: 'Kiến trúc & Bảo mật',
        icon: null,
        sortOrder: 1,
        version: 1,
        deletedAt: null,
        updatedAt: now,
      },
      {
        id: folderAiId,
        workspaceId: wsPersonalId,
        parentId: folderArchId,
        name: 'Tìm kiếm & Dữ liệu',
        icon: null,
        sortOrder: 2,
        version: 1,
        deletedAt: null,
        updatedAt: now,
      },
    ],
    notes,
    noteLinks: [],
    quotas: [
      {
        workspaceId: wsPersonalId,
        aiTokensUsed: 1200,
        aiTokensLimit: 100000,
        storageBytesUsed: 24576,
        storageLimit: 1073741824,
        resetAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
      },
      {
        workspaceId: wsTeamId,
        aiTokensUsed: 0,
        aiTokensLimit: 250000,
        storageBytesUsed: 4096,
        storageLimit: 5368709120,
        resetAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
      },
    ],
    auditLogs: [
      {
        id: crypto.randomUUID(),
        workspaceId: wsPersonalId,
        actorId: demoUserId,
        action: 'WORKSPACE_SEEDED',
        targetType: 'workspace',
        targetId: wsPersonalId,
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

/**
 * Rebuilds outgoing [[WikiLink]] edges for a single non-encrypted note inside its workspace.
 */
export function rebuildNoteLinks(state: DatabaseState, note: StoredNote): void {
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

class JsonStore {
  public state: DatabaseState;

  constructor() {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(DB_PATH)) {
      try {
        const raw = fs.readFileSync(DB_PATH, 'utf8');
        this.state = JSON.parse(raw) as DatabaseState;
      } catch {
        this.state = createInitialSeed();
        this.save();
      }
    } else {
      this.state = createInitialSeed();
      this.save();
    }
  }

  public save(): void {
    fs.writeFileSync(DB_PATH, JSON.stringify(this.state, null, 2), 'utf8');
  }

  public addAuditLog(entry: Omit<AuditLogDTO, 'id' | 'createdAt'>): void {
    this.state.auditLogs.unshift({
      ...entry,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    });
    if (this.state.auditLogs.length > 500) {
      this.state.auditLogs.length = 500;
    }
    this.save();
  }
}

export const db = new JsonStore();
