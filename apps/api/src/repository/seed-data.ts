import type { NoteBlock } from '@note/shared-types';

export const DEMO_USER_ID = '11111111-1111-4111-8111-111111111111';
export const DEMO_PERSONAL_WS_ID = '22222222-2222-4222-8222-222222222221';
export const DEMO_TEAM_WS_ID = '22222222-2222-4222-8222-222222222222';

export const DEMO_FOLDER_PLAN_ID = '33333333-3333-4333-8333-333333333331';
export const DEMO_FOLDER_ARCH_ID = '33333333-3333-4333-8333-333333333332';
export const DEMO_FOLDER_AI_ID = '33333333-3333-4333-8333-333333333333';

export interface SeedNoteSpec {
  id: string;
  workspaceId: string;
  folderId: string | null;
  authorId: string;
  title: string;
  isPinned?: boolean;
  tags: string[];
  blocks: NoteBlock[];
}

export const DEMO_FOLDERS_SEED = [
  {
    id: DEMO_FOLDER_PLAN_ID,
    workspaceId: DEMO_PERSONAL_WS_ID,
    parentId: null,
    name: 'Kế hoạch & Hướng dẫn',
    icon: null as string | null,
    color: '#FBBF24',
    sortOrder: 0,
  },
  {
    id: DEMO_FOLDER_ARCH_ID,
    workspaceId: DEMO_PERSONAL_WS_ID,
    parentId: null,
    name: 'Kiến trúc & Bảo mật',
    icon: null as string | null,
    color: '#6366F1',
    sortOrder: 1,
  },
  {
    id: DEMO_FOLDER_AI_ID,
    workspaceId: DEMO_PERSONAL_WS_ID,
    parentId: DEMO_FOLDER_ARCH_ID,
    name: 'Tìm kiếm & Dữ liệu',
    icon: null as string | null,
    color: '#10B981',
    sortOrder: 2,
  },
];

export const DEMO_NOTES_SEED: SeedNoteSpec[] = [
  {
    id: '44444444-4444-4444-8444-444444444441',
    workspaceId: DEMO_PERSONAL_WS_ID,
    folderId: DEMO_FOLDER_PLAN_ID,
    authorId: DEMO_USER_ID,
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
          'Bạn có thể khám phá [[Kiến trúc Hệ thống & Sync CRDT]], xem cách hoạt động của [[Bảo mật Đa lớp & E2EE Vault]], hoặc tìm hiểu về [[Trợ lý AI RAG & pgvector]].',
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
  },
  {
    id: '44444444-4444-4444-8444-444444444442',
    workspaceId: DEMO_PERSONAL_WS_ID,
    folderId: DEMO_FOLDER_ARCH_ID,
    authorId: DEMO_USER_ID,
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
  },
  {
    id: '44444444-4444-4444-8444-444444444443',
    workspaceId: DEMO_PERSONAL_WS_ID,
    folderId: DEMO_FOLDER_ARCH_ID,
    authorId: DEMO_USER_ID,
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
  },
  {
    id: '44444444-4444-4444-8444-444444444444',
    workspaceId: DEMO_PERSONAL_WS_ID,
    folderId: DEMO_FOLDER_AI_ID,
    authorId: DEMO_USER_ID,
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
  },
  {
    id: '44444444-4444-4444-8444-444444444445',
    workspaceId: DEMO_PERSONAL_WS_ID,
    folderId: DEMO_FOLDER_ARCH_ID,
    authorId: DEMO_USER_ID,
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
  },
  {
    id: '44444444-4444-4444-8444-444444444446',
    workspaceId: DEMO_TEAM_WS_ID,
    folderId: null,
    authorId: DEMO_USER_ID,
    title: 'Lộ trình Ra mắt MVP Nhóm',
    isPinned: true,
    tags: ['roadmap', 'team'],
    blocks: [
      {
        id: 'bt1',
        type: 'heading2',
        content: 'Mục tiêu Chặng 1',
      },
      {
        id: 'bt2',
        type: 'todo',
        content: 'Chuyển Backend sang PostgreSQL + Prisma + RBAC + Version History',
        checked: true,
      },
      {
        id: 'bt3',
        type: 'todo',
        content: 'Hoàn thiện bộ test tích hợp bảo mật IDOR & Refresh Token Reuse',
        checked: false,
      },
    ],
  },
];
