# Đặc tả Chi tiết Schema, API Contract & Hạ tầng Sync/Indexing

> [!NOTE]
> Đây là bước hoàn thiện bản thiết kế kỹ thuật (Technical Blueprint) trước khi khởi tạo mã nguồn Monorepo. Tài liệu quy định chi tiết cấu trúc bảng dữ liệu (`Prisma + pgvector`), hợp đồng giao tiếp (`REST + SSE + WebSocket Yjs`), và luồng xử lý dữ liệu nền.

---

## 1. Luồng Xử lý Dữ liệu & Nguyên tắc Single Source of Truth

> [!IMPORTANT]
> **Nguyên tắc Single Source of Truth (Đã khắc phục Dual Source-of-Truth):**
> - Mọi thay đổi **nội dung ghi chú** chỉ đi qua **Yjs CRDT** (`WSS /ws/sync` hoặc Local DB). Endpoint `PATCH /api/v1/notes/:id` (REST) **chỉ** được phép cập nhật metadata (`title`, `folderId`, `isPinned`, `isArchived`).
> - Các trường `plainText` và `contentBlocks` được **trích xuất bất đồng bộ theo cơ chế debounce (5–10 giây sau khi ngừng gõ)** bởi `yjs-snapshot-worker` (BullMQ), tuyệt đối không giải mã Yjs đồng bộ trên WebSocket Gateway.
> - Với ghi chú bật **E2EE (`isEncrypted = true`)**, server hoạt động như **Dumb Relay** (chỉ lưu và chuyển tiếp binary đã mã hóa, **không** trích xuất `plainText`, **không** đẩy vào Meilisearch hay AI RAG).

Mỗi khi ghi chú Standard được đồng bộ và qua ngưỡng debounce, hệ thống kích hoạt luồng xử lý nền gồm 3 nhánh song song:

```mermaid
flowchart LR
    Save["Yjs Snapshot Worker\n(Debounced 5-10s)"] --> Parse["1. Link Parser"]
    Save --> Queue["BullMQ Background Queue"]

    Parse -->|"Trich xuat [[Note]]"| GraphDB[("PostgreSQL: note_links")]
    GraphDB -->|"Cap nhat"| Backlinks["Backlinks & Graph View"]

    Queue -->|"Full-text"| Meili[("Meilisearch Index")]
    Queue -->|"Chunking (500 tokens)"| Embed["LLM Embedding API"]
    Embed -->|"Vector 1536d"| PgVec[("PostgreSQL: pgvector")]
```

---

## 2. Thiết kế Schema Cơ sở Dữ liệu (Prisma Blueprint)

Dưới đây là đặc tả các bảng chính trong `apps/api/prisma/schema.prisma`, sử dụng PostgreSQL kèm extension `pgvector`:

```prisma
// Bật extension pgvector trong PostgreSQL: CREATE EXTENSION IF NOT EXISTS vector;

enum WorkspaceType {
  PERSONAL
  TEAM
}

enum WorkspaceRole {
  OWNER
  ADMIN
  MEMBER
}

enum SharePermission {
  VIEW
  COMMENT
  EDIT
}

model User {
  id           String   @id @default(uuid())
  email        String   @unique
  passwordHash String?  @map("password_hash")
  fullName     String   @map("full_name")
  avatarUrl    String?  @map("avatar_url")
  totpSecret   String?  @map("totp_secret")
  createdAt    DateTime @default(now()) @map("created_at")

  workspaces   WorkspaceMember[]
  notes        Note[]
  comments     BlockComment[]

  @@map("users")
}

model Workspace {
  id        String        @id @default(uuid())
  name      String
  type      WorkspaceType @default(PERSONAL)
  ownerId   String        @map("owner_id")
  createdAt DateTime      @default(now()) @map("created_at")

  members   WorkspaceMember[]
  folders   Folder[]
  notes     Note[]
  tags      Tag[]

  @@map("workspaces")
}

model WorkspaceMember {
  workspaceId String        @map("workspace_id")
  userId      String        @map("user_id")
  role        WorkspaceRole @default(MEMBER)

  workspace   Workspace     @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  user        User          @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@id([workspaceId, userId])
  @@map("workspace_members")
}

model Folder {
  id          String    @id @default(uuid())
  workspaceId String    @map("workspace_id")
  parentId    String?   @map("parent_id")
  name        String
  icon        String?
  sortOrder   Int       @default(0) @map("sort_order")
  version     Int       @default(1)
  deletedAt   DateTime? @map("deleted_at") // Tombstone cho Offline Delta Sync
  updatedAt   DateTime  @updatedAt @map("updated_at")

  workspace   Workspace @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  parent      Folder?   @relation("FolderTree", fields: [parentId], references: [id])
  children    Folder[]  @relation("FolderTree")
  notes       Note[]

  @@index([workspaceId, parentId, deletedAt])
  @@map("folders")
}

model Note {
  id            String    @id @default(uuid())
  workspaceId   String    @map("workspace_id")
  folderId      String?   @map("folder_id")
  authorId      String    @map("author_id")
  title         String    @default("Untitled")
  contentBlocks Json      @default("[]") @map("content_blocks") // Derived cache tu Worker
  plainText     String    @default("") @map("plain_text")       // Derived cache tu Worker
  yjsState      Bytes?    @map("yjs_state")                     // Single Source of Truth (hoac encrypted blob)
  isEncrypted   Boolean   @default(false) @map("is_encrypted")  // True neu thuoc E2EE Personal Vault
  isPinned      Boolean   @default(false) @map("is_pinned")
  isArchived    Boolean   @default(false) @map("is_archived")
  version       Int       @default(1)
  deletedAt     DateTime? @map("deleted_at")
  createdAt     DateTime  @default(now()) @map("created_at")
  updatedAt     DateTime  @updatedAt @map("updated_at")

  workspace     Workspace       @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  folder        Folder?         @relation(fields: [folderId], references: [id], onDelete: SetNull)
  author        User            @relation(fields: [authorId], references: [id])
  outgoingLinks NoteLink[]      @relation("SourceNote")
  incomingLinks NoteLink[]      @relation("TargetNote")
  embeddings    NoteEmbedding[]
  tags          NoteTag[]
  attachments   Attachment[]
  versions      NoteVersion[]
  shares        NoteShare[]
  comments      BlockComment[]

  @@index([workspaceId, deletedAt, updatedAt])
  @@map("notes")
}

model NoteLink {
  id           String   @id @default(uuid())
  sourceNoteId String   @map("source_note_id")
  targetNoteId String   @map("target_note_id")
  anchorText   String?  @map("anchor_text")
  createdAt    DateTime @default(now()) @map("created_at")

  sourceNote   Note     @relation("SourceNote", fields: [sourceNoteId], references: [id], onDelete: Cascade)
  targetNote   Note     @relation("TargetNote", fields: [targetNoteId], references: [id], onDelete: Cascade)

  @@unique([sourceNoteId, targetNoteId])
  @@index([targetNoteId]) // Tăng tốc truy vấn Backlinks
  @@map("note_links")
}

model NoteEmbedding {
  id           String                       @id @default(uuid())
  noteId       String                       @map("note_id")
  chunkIndex   Int                          @map("chunk_index")
  chunkContent String                       @map("chunk_content")
  embedding    Unsupported("vector(1536)")? // Tạo HNSW index bằng raw SQL migration
  updatedAt    DateTime                     @updatedAt @map("updated_at")

  note         Note                         @relation(fields: [noteId], references: [id], onDelete: Cascade)

  @@index([noteId])
  @@map("note_embeddings")
}

model Tag {
  id          String    @id @default(uuid())
  workspaceId String    @map("workspace_id")
  name        String    // Hỗ trợ nested tag dạng "hoc-tap/ai"
  color       String?
  deletedAt   DateTime? @map("deleted_at") // Tombstone cho Offline Delta Sync
  updatedAt   DateTime  @updatedAt @map("updated_at")

  workspace   Workspace @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  notes       NoteTag[]

  @@unique([workspaceId, name])
  @@map("tags")
}

model NoteTag {
  noteId String @map("note_id")
  tagId  String @map("tag_id")

  note   Note   @relation(fields: [noteId], references: [id], onDelete: Cascade)
  tag    Tag    @relation(fields: [tagId], references: [id], onDelete: Cascade)

  @@id([noteId, tagId])
  @@map("note_tags")
}

enum AttachmentStatus {
  PENDING
  ACTIVE
  ORPHANED
}

model Attachment {
  id         String           @id @default(uuid())
  noteId     String           @map("note_id")
  fileName   String           @map("file_name")
  mimeType   String           @map("mime_type")
  fileSize   BigInt           @map("file_size")
  storageKey String           @map("storage_key")
  status     AttachmentStatus @default(PENDING) // Cronjob don file PENDING/ORPHANED qua 7 ngay
  createdAt  DateTime         @default(now()) @map("created_at")

  note       Note             @relation(fields: [noteId], references: [id], onDelete: Cascade)

  @@index([status, createdAt])
  @@map("attachments")
}

model UsageQuota {
  workspaceId      String   @id @map("workspace_id")
  aiTokensUsed     Int      @default(0) @map("ai_tokens_used")
  aiTokensLimit    Int      @default(100000) @map("ai_tokens_limit")
  storageBytesUsed BigInt   @default(0) @map("storage_bytes_used")
  storageLimit     BigInt   @default(1073741824) @map("storage_limit") // 1GB mac dinh
  resetAt          DateTime @map("reset_at")

  @@map("usage_quotas")
}

model AuditLog {
  id          String   @id @default(uuid())
  workspaceId String?  @map("workspace_id")
  actorId     String   @map("actor_id")
  action      String   // VD: AUTH_LOGIN, SHARE_CREATE, MEMBER_REMOVE, EXPORT_ALL
  targetType  String?  @map("target_type")
  targetId    String?  @map("target_id")
  ipAddress   String?  @map("ip_address")
  createdAt   DateTime @default(now()) @map("created_at")

  @@index([workspaceId, createdAt])
  @@index([actorId, createdAt])
  @@map("audit_logs")
}

model NoteVersion {
  id              String   @id @default(uuid())
  noteId          String   @map("note_id")
  editedBy        String   @map("edited_by")
  snapshotContent Json     @map("snapshot_content")
  createdAt       DateTime @default(now()) @map("created_at")

  note            Note     @relation(fields: [noteId], references: [id], onDelete: Cascade)

  @@index([noteId, createdAt])
  @@map("note_versions")
}

model NoteShare {
  id               String          @id @default(uuid())
  noteId           String          @map("note_id")
  sharedWithUserId String?         @map("shared_with_user_id")
  publicToken      String?         @unique @map("public_token")
  permission       SharePermission @default(VIEW)
  expiresAt        DateTime?       @map("expires_at")

  note             Note            @relation(fields: [noteId], references: [id], onDelete: Cascade)

  @@map("note_shares")
}

model BlockComment {
  id        String   @id @default(uuid())
  noteId    String   @map("note_id")
  blockId   String   @map("block_id")
  authorId  String   @map("author_id")
  content   String
  resolved  Boolean  @default(false)
  createdAt DateTime @default(now()) @map("created_at")

  note      Note     @relation(fields: [noteId], references: [id], onDelete: Cascade)
  author    User     @relation(fields: [authorId], references: [id])

  @@index([noteId, blockId])
  @@map("block_comments")
}
```

---

## 3. API Contract Chi tiết

### 3.1. REST Endpoints Trọng tâm

#### A. Lấy Dữ liệu Graph View (`GET /api/v1/workspaces/:workspaceId/graph`)
- **Query Params:** `?centerNoteId=<uuid>&depth=2&tag=<name>` (nếu không truyền `centerNoteId` sẽ trả về Global Graph).
- **Response (`200 OK`):**
```json
{
  "nodes": [
    {
      "id": "note-uuid-1",
      "title": "Kien truc Microservices",
      "folderId": "folder-uuid-1",
      "tags": ["backend", "system-design"],
      "linkCount": 5
    }
  ],
  "edges": [
    {
      "source": "note-uuid-1",
      "target": "note-uuid-2"
    }
  ]
}
```

#### B. Lấy Backlinks của một Ghi chú (`GET /api/v1/notes/:noteId/backlinks`)
- **Bảo mật:** Bắt buộc kiểm tra quyền đọc trên **cả `targetNoteId` và từng `sourceNoteId`** (tránh lộ tiêu đề/snippet của ghi chú bí mật). **Tắt hoàn toàn** trên endpoint Public Share (`GET /api/v1/public/notes/:token`).
- **Response (`200 OK`):**
```json
{
  "linkedMentions": [
    {
      "sourceNoteId": "note-uuid-3",
      "title": "Ghi chep hop tuan 12",
      "snippet": "...can ap dung [[Kien truc Microservices]] cho module thanh toan..."
    }
  ]
}
```

#### D. Đồng bộ Offline Metadata (`POST /api/v1/sync/metadata`)
- **Mục đích:** Đồng bộ cây `Folder`, `Tag`, và metadata của `Note` (`title`, `folderId`, `deletedAt`) theo cơ chế **Delta Sync + Idempotency Key (`clientMutationId`)**.
- **Quy tắc giải quyết xung đột:**
  - **Folder bị xóa ở máy khác:** Nếu Note mới tạo offline trỏ vào `folderId` đã có `deletedAt != null`, server tự động gắn `folderId = null` (đưa về Root/Inbox) thay vì ném lỗi Foreign Key làm kẹt hàng đợi.
  - **Delete vs Edit Race Condition:** Áp dụng quy tắc **Edit-wins-over-Delete** — nếu một Note bị xóa mềm (`deletedAt`) trước đó nhưng client offline vẫn có chỉnh sửa mới hơn, Note được tự động khôi phục kèm bản sửa để không bao giờ mất công sức viết của người dùng.

#### E. Nén Yjs Document (Yjs Compaction)
- Khi kích thước `yjsState` vượt ngưỡng (VD: `> 512KB`) và không còn client nào đang kết nối trong phòng WebSocket, Worker thực hiện `Y.encodeStateAsUpdate(doc)` để gộp toàn bộ lịch sử tombstone thành một snapshot gọn nhẹ sau khi đã lưu bản sao lưu vào `NoteVersion`.

#### C. Upload Tệp đính kèm (`POST /api/v1/attachments/presigned-url`)
- **Request:** `{ "noteId": "uuid", "fileName": "diagram.png", "mimeType": "image/png", "fileSize": 204800 }`
- **Response (`200 OK`):** `{ "uploadUrl": "https://r2.example.com/...", "attachmentId": "uuid", "storageKey": "workspaces/.../diagram.png" }`
- Client upload trực tiếp binary lên `uploadUrl` bằng `PUT`, giúp Backend không bị nghẽn băng thông.

### 3.2. AI RAG Streaming (`POST /api/v1/ai/ask`) — Server-Sent Events (SSE)
- **Request:**
```json
{
  "workspaceId": "workspace-uuid",
  "question": "Tong hop cac y tuong ve tinh nang Offline-first trong cac ghi chu cua toi",
  "history": []
}
```
- **SSE Stream Events:**
  - `event: sources` -> `data: [{"noteId": "uuid-1", "title": "Note A", "score": 0.89}]`
  - `event: token` -> `data: {"text": "Dua tren ghi chu [[Note A]], ban da de xuat..."}`
  - `event: done` -> `data: {"usage": {"promptTokens": 420, "completionTokens": 150}}`

### 3.3. WebSocket Realtime Sync Protocol (`WSS /ws/sync`)
Kết nối kèm JWT qua query/header, tham gia room theo `note:<noteId>`:
- **Binary Frame (`y-protocols` chuẩn):**
  - `0x00` (`SYNC_STEP_1`): Client gửi State Vector cục bộ để xin các phần còn thiếu.
  - `0x01` (`SYNC_STEP_2`): Server/Client trả về các Yjs update còn thiếu.
  - `0x02` (`YJS_UPDATE`): Broadcast delta ngay khi có người gõ.
- **Awareness Frame (`0x01` sub-protocol):**
  - Truyền vị trí con trỏ (`cursor: { anchor, head }`), tên và màu sắc của người dùng đang online trong ghi chú đó (lưu tạm trên Redis, không ghi xuống PostgreSQL).

---

## 4. Hạ tầng Phát triển Local (`docker-compose.yml` Blueprint)

Để chạy toàn bộ hệ thống ở máy local trong các bước tiếp theo, môi trường Docker Compose sẽ gồm 3 service nền tảng:
1. **`postgres` (`pgvector/pgvector:pg16`):** Cổng `5432`, lưu dữ liệu chính + vector embeddings.
2. **`redis` (`redis:7-alpine`):** Cổng `6379`, phục vụ BullMQ job queue và WebSocket Pub/Sub.
3. **`meilisearch` (`getmeili/meilisearch:v1.11`):** Cổng `7700`, phục vụ Full-text Search tiếng Việt tức thì.

