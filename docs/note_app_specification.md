# Đặc tả Kỹ thuật & Kế hoạch Xây dựng Hệ thống Web & App Ghi chú (Hybrid Notion + Obsidian)

> [!NOTE]
> Bản đặc tả này đã được tinh chỉnh theo định hướng sản phẩm **kết hợp giữa Notion (Block Editor hiện đại, Workspace, Cộng tác thời gian thực) và Obsidian (Quản lý tri thức cá nhân, Markdown, Backlinks, Graph View)**, triển khai đa nền tảng trên **Web, Desktop (Windows/macOS) và Mobile (iOS/Android)** với **Offline-first** và **Trợ lý AI**.

---

## 1. Tổng quan Sản phẩm (Product Overview)

### 1.1. Tầm nhìn & Giá trị cốt lõi
Xây dựng một **"Bộ não thứ hai có khả năng cộng tác" (Collaborative Second Brain)** với 4 trụ cột:
1. **Linh hoạt như Notion:** Trình soạn thảo theo khối (Block-based Editor), hỗ trợ gõ lệnh `/` (Slash commands), kéo thả khối, chia sẻ Workspace và cùng chỉnh sửa thời gian thực.
2. **Liên kết tri thức như Obsidian:** Hỗ trợ cú pháp Markdown thuần, liên kết hai chiều (`[[Tên ghi chú]]` - Backlinks) và **Biểu đồ tri thức (Graph View)** trực quan hóa mối quan hệ giữa các ghi chú.
3. **Offline-first thực thụ:** Mọi thao tác đọc/viết đều phản hồi tức thì từ bộ nhớ cục bộ (Local DB) và tự động đồng bộ không mất dữ liệu khi có mạng.
4. **Trợ lý AI tích hợp sâu:** Tóm tắt ghi chú, gợi ý thẻ (Tags), gợi ý liên kết tri thức và hỏi đáp thông minh (RAG) trên toàn bộ kho ghi chú.

### 1.2. Nền tảng phát hành
- **Web App:** Next.js (Responsive cho cả Desktop browser và Mobile browser).
- **Desktop App (Windows & macOS):** Tauri (tái sử dụng UI từ Next.js, dung lượng nhẹ, truy cập filesystem local nhanh).
- **Mobile App (iOS & Android):** React Native (Expo) tối ưu trải nghiệm chạm, ghi chú nhanh (Quick Capture), widget màn hình chính.

---

## 2. Yêu cầu Chức năng (Functional Requirements)

### 2.1. Quản lý Tài khoản & Không gian làm việc (Auth & Workspace)
- Đăng ký / Đăng nhập qua Email + Mật khẩu, OAuth2 (Google, GitHub, Apple), hỗ trợ 2FA (TOTP).
- Phân tách **Personal Workspace** (kho tri thức cá nhân) và **Team Workspace** (dự án nhóm).
- Quản lý thiết bị đăng nhập và thu hồi phiên làm việc từ xa.

### 2.2. Trình soạn thảo lai: Block Editor + Markdown
- **Dual-mode tương thích:** Gõ Markdown trực tiếp (tự động chuyển thành Block đẹp mắt) hoặc dùng Slash Command (`/`) để chèn nhanh.
- **Các loại Block hỗ trợ:**
  - Văn bản, Tiêu đề (H1–H6), Callout, Quote, Divider.
  - To-do Checklist, Bullet/Numbered list, Toggle list (thu gọn/mở rộng).
  - Bảng (Table), **Code Block** (highlight cú pháp, copy nhanh), **Công thức toán (LaTeX/KaTeX)**, Sơ đồ **Mermaid**.
  - Nhúng ảnh (kéo thả, dán clipboard), PDF, file âm thanh, video.
- **Tạo liên kết nhanh:** Gõ `[[` để tìm và liên kết tới một ghi chú khác trong Workspace.

### 2.3. Quản lý Tri thức Cá nhân (PKM - Obsidian Style)
- **Backlinks Panel:** Ở cuối hoặc thanh bên của mỗi ghi chú, tự động liệt kê tất cả các ghi chú khác đang trỏ tới ghi chú hiện tại (Linked & Unlinked Mentions).
- **Graph View (Biểu đồ Tri thức):**
  - **Local Graph:** Hiển thị các ghi chú liên quan trực tiếp (bậc 1, bậc 2) của ghi chú đang mở.
  - **Global Graph:** Toàn cảnh mạng lưới tri thức trong Workspace, hỗ trợ lọc theo Tag/Folder, phóng to/thu nhỏ và click để mở ghi chú.
- **Tổ chức đa chiều:** Kết hợp Thư mục phân cấp (Folders), Thẻ (Tags lồng nhau như `#hoc-tap/ai`), Ghim (Pin) và Yêu thích (Favorite).

### 2.4. Offline-first & Cộng tác Thời gian thực (Notion Style)
- **Lưu trữ cục bộ:** IndexedDB (Web/Desktop) và SQLite (Mobile) lưu toàn bộ dữ liệu Workspace.
- **Đồng bộ CRDT (Yjs):** Tự động gộp (merge) các thay đổi song song từ nhiều thiết bị hoặc nhiều người dùng mà không gây xung đột hay ghi đè dữ liệu.
- **Cộng tác nhóm:**
  - Phân quyền chi tiết: `Owner`, `Editor`, `Commenter`, `Viewer`.
  - Hiển thị con trỏ trực tiếp (Live Cursors), tên người đang sửa và bình luận theo từng Block (Block Comments).
  - Xuất bản ghi chú ra Public Link (tùy chọn mật khẩu, hết hạn).

### 2.5. Trợ lý AI (AI Copilot & Knowledge RAG)
- **AI Editor Actions:** Tóm tắt ghi chú dài, viết tiếp ý tưởng, sửa chính tả/văn phong, trích xuất danh sách việc cần làm (Action Items) từ biên bản họp.
- **Tự động tổ chức:** Gợi ý Tags phù hợp và phát hiện các ghi chú có nội dung tương đồng để gợi ý tạo Backlink.
- **Hỏi đáp Kho tri thức (AI Q&A / RAG):** Đặt câu hỏi bằng ngôn ngữ tự nhiên (VD: *"Tổng hợp các ý tưởng về dự án X mà tôi đã ghi tháng trước"*) — AI tìm kiếm ngữ nghĩa trên các ghi chú được cấp phép và trả lời kèm trích dẫn nguồn ghi chú.

### 2.6. Tìm kiếm, Lịch sử Phiên bản & Import/Export
- **Tìm kiếm lai (Hybrid Search):** Kết hợp Full-text Search (tìm chính xác từ khóa, hỗ trợ tiếng Việt có dấu/không dấu) và Semantic Search (tìm theo ý nghĩa).
- **Version History:** Lưu snapshot tự động, xem diff giữa các phiên bản và khôi phục.
- **Import / Export:** Nhập từ file `.md` (Obsidian Vault), Notion export; Xuất ra Markdown (giữ nguyên `[[links]]`), PDF, HTML.

---

## 3. Yêu cầu Phi chức năng (Non-Functional Requirements)

| Nhóm yêu cầu | Chỉ tiêu kỹ thuật |
| :--- | :--- |
| **Hiệu năng (Performance)** | Độ trễ gõ phím < 16ms (60fps); Mở ghi chú từ Local DB < 50ms; Render Graph View mượt với >= 5.000 nodes (dùng WebGL/Canvas). |
| **Đồng bộ (Sync)** | Độ trễ đồng bộ Real-time < 300ms qua WebSocket; Nén binary delta của Yjs để tiết kiệm băng thông Mobile. |
| **Bảo mật (Security)** | TLS 1.3 khi truyền tải; AES-256 khi lưu trữ; Kiểm soát truy cập chặt chẽ (RBAC) ở cả tầng API và AI RAG (AI chỉ đọc ghi chú user có quyền). |
| **Độ tin cậy (Reliability)** | Uptime >= 99.9%; Backup PostgreSQL tự động hàng ngày (PITR); Hàng đợi Retry khi AI/Worker quá tải. |

---

## 4. Kiến trúc Hệ thống & Tech Stack Đã Chốt

### 4.1. Tech Stack Chi tiết
- **Web App:** Next.js (App Router) + TypeScript + Tailwind CSS + **TipTap / BlockNote** (Editor) + **Yjs** (CRDT) + **Force-Graph / Sigma.js** (WebGL Graph View).
- **Desktop App:** **Tauri** (Rust shell nhẹ ~10MB, bọc Next.js client, hỗ trợ phím tắt toàn cục & lưu trữ local).
- **Mobile App:** **React Native (Expo)** + TypeScript + `react-native-sqlite-storage` / WatermelonDB + WebView/Native Bridge cho Rich-text Editor đồng bộ Yjs.
- **Backend API & Sync:** **NestJS** (Node.js + TypeScript) chia module rõ ràng: Auth, Workspace/Note CRUD, WebSocket Yjs Sync Gateway.
- **Database & Search:**
  - **PostgreSQL + `pgvector`:** Lưu dữ liệu quan hệ, nội dung Block (JSONB), trạng thái nhị phân Yjs (`bytea`) và Vector Embeddings cho AI RAG.
  - **Redis:** Pub/Sub đồng bộ giữa nhiều instance WebSocket, lưu trạng thái Presence (ai đang online), Cache & Rate limiting.
  - **Meilisearch / Typesense:** Tìm kiếm toàn văn siêu nhanh, hỗ trợ tiếng Việt.
- **Storage & AI:** **Cloudflare R2 / AWS S3** (ảnh, file đính kèm); **Background Worker (BullMQ)** xử lý cắt chunk & tạo Vector Embedding qua Gemini/OpenAI API.

### 4.2. Sơ đồ Kiến trúc Tổng thể

```mermaid
flowchart TD
    subgraph Clients["Tầng Client (Offline-First)"]
        Web["Web App (Next.js)"]
        Desktop["Desktop App (Tauri)"]
        Mobile["Mobile App (React Native)"]
        LocalDB[("Local DB: IndexedDB / SQLite")]
        Web --> LocalDB
        Desktop --> LocalDB
        Mobile --> LocalDB
    end

    subgraph Gateway["Tầng Biên & Bảo mật"]
        CDN["CDN & WAF"]
        LB["Load Balancer / Reverse Proxy"]
        CDN --> LB
    end

    subgraph Backend["Backend Services (NestJS Monorepo)"]
        API["REST API (Auth, Notes, Graph, Share)"]
        WS["Realtime Sync Gateway (WebSocket + Yjs)"]
        AISvc["AI & RAG Service (Embeddings + Q&A)"]
        Queue["Job Queue (BullMQ Workers)"]
    end

    subgraph Data["Tầng Lưu trữ & Tìm kiếm"]
        PG[("PostgreSQL + pgvector")]
        Redis[("Redis (Pub/Sub, Presence, Cache)")]
        Search[("Meilisearch (Full-text Search)")]
        S3[("Object Storage (Cloudflare R2 / S3)")]
    end

    LLM["External LLM API (Gemini / OpenAI)"]

    Clients -->|"HTTPS / WSS"| Gateway
    LB --> API
    LB --> WS
    LB --> AISvc

    API --> PG
    API --> Search
    API --> S3
    API --> Queue

    WS --> Redis
    WS --> PG

    Queue -->|"Index Text"| Search
    Queue -->|"Chunk & Embed"| LLM
    Queue -->|"Save Vectors"| PG

    AISvc -->|"Vector Search"| PG
    AISvc -->|"Generate Answer"| LLM
```

---

## 5. Thiết kế Cơ sở Dữ liệu (ERD)

Đã bổ sung **`NOTE_LINKS`** (phục vụ Backlinks & Graph View) và **`NOTE_EMBEDDINGS`** (phục vụ AI RAG với `pgvector`).

```mermaid
erDiagram
    USERS ||--o{ WORKSPACE_MEMBERS : "tham gia"
    WORKSPACES ||--o{ WORKSPACE_MEMBERS : "co"
    WORKSPACES ||--o{ FOLDERS : "chua"
    WORKSPACES ||--o{ NOTES : "chua"
    FOLDERS ||--o{ FOLDERS : "thu muc con"
    FOLDERS ||--o{ NOTES : "phan loai"
    USERS ||--o{ NOTES : "tao"
    NOTES ||--o{ NOTE_LINKS : "lien ket di (source)"
    NOTES ||--o{ NOTE_LINKS : "duoc tro toi (target)"
    NOTES ||--o{ NOTE_EMBEDDINGS : "phan manh vector"
    NOTES ||--o{ NOTE_VERSIONS : "luu lich su"
    NOTES ||--o{ ATTACHMENTS : "dinh kem"
    NOTES ||--o{ NOTE_SHARES : "chia se"
    NOTES ||--o{ NOTE_TAGS : "gan the"
    TAGS ||--o{ NOTE_TAGS : "thuoc"

    USERS {
        uuid id PK
        string email UK
        string password_hash
        string full_name
        string avatar_url
        timestamp created_at
    }

    WORKSPACES {
        uuid id PK
        string name
        string type "personal | team"
        uuid owner_id FK
        timestamp created_at
    }

    WORKSPACE_MEMBERS {
        uuid workspace_id FK
        uuid user_id FK
        string role "owner | admin | member"
    }

    FOLDERS {
        uuid id PK
        uuid workspace_id FK
        uuid parent_id FK
        string name
        string icon
        int sort_order
    }

    NOTES {
        uuid id PK
        uuid workspace_id FK
        uuid folder_id FK
        uuid author_id FK
        string title
        jsonb content_blocks
        bytea yjs_state
        boolean is_pinned
        boolean is_archived
        timestamp deleted_at
        timestamp updated_at
    }

    NOTE_LINKS {
        uuid id PK
        uuid source_note_id FK
        uuid target_note_id FK
        string anchor_text
        timestamp created_at
    }

    NOTE_EMBEDDINGS {
        uuid id PK
        uuid note_id FK
        int chunk_index
        text chunk_content
        vector embedding "pgvector(1536)"
        timestamp updated_at
    }

    TAGS {
        uuid id PK
        uuid workspace_id FK
        string name
        string color
    }

    NOTE_TAGS {
        uuid note_id FK
        uuid tag_id FK
    }

    ATTACHMENTS {
        uuid id PK
        uuid note_id FK
        string file_name
        string mime_type
        bigint file_size
        string storage_key
        timestamp created_at
    }

    NOTE_VERSIONS {
        uuid id PK
        uuid note_id FK
        uuid edited_by FK
        jsonb snapshot_content
        timestamp created_at
    }

    NOTE_SHARES {
        uuid id PK
        uuid note_id FK
        uuid shared_with_user_id FK
        string public_token UK
        string permission "view | comment | edit"
        timestamp expires_at
    }
```

---

## 6. Các Sơ đồ Luồng Nghiệp vụ & Trạng thái

### 6.1. Luồng Người dùng & Quản lý Tri thức (User Flow)

```mermaid
flowchart LR
    Start(["Mo Web / Desktop / Mobile"]) --> AuthCheck{"Da dang nhap?"}
    AuthCheck -->|"Chua"| Login["Dang nhap / OAuth2"]
    AuthCheck -->|"Roi"| LoadLocal["Doc ngay tu Local DB"]
    Login --> SyncInit["Dong bo Workspace"]
    SyncInit --> Workspace["Man hinh chinh"]
    LoadLocal --> Workspace

    Workspace --> Action{"Chon thao tac"}
    Action -->|"Soan thao"| Editor["Block Editor + Markdown"]
    Action -->|"Kham pha"| Graph["Mo Graph View / Backlinks"]
    Action -->|"Hoi dap"| AI["Chat voi AI (RAG)"]

    Editor -->|"Go [["| LinkSuggest["Goi y & Tao Backlink"]]
    Editor -->|"Online"| RealtimeSync["Dong bo Yjs WebSocket"]
    Editor -->|"Offline"| LocalQueue["Luu Local Queue cho mang"]
```

### 6.2. Sơ đồ Tuần tự: Đồng bộ Offline-first & Cộng tác Thời gian thực

```mermaid
sequenceDiagram
    actor U1 as Nguoi dung A (Offline)
    actor U2 as Nguoi dung B (Online)
    participant LocalA as Local DB A
    participant Sync as NestJS Sync Gateway (Yjs)
    participant PG as PostgreSQL

    U2->>Sync: Sua cung ghi chu (gui Yjs Delta B)
    Sync->>PG: Luu yjs_state moi
    Note over U1,LocalA: Nguoi dung A mat mang nhung van go binh thuong
    U1->>LocalA: Luu Yjs Delta A vao IndexedDB/SQLite

    Note over U1,Sync: Nguoi dung A co mang tro lai

    LocalA->>Sync: Ket noi WebSocket & gui State Vector + Delta A
    Sync->>Sync: Yjs CRDT Merge (Delta A + Delta B)
    Sync->>PG: Cap nhat trang thai da hop nhat
    Sync-->>LocalA: Gui Delta B ve cho A
    Sync-->>U2: Broadcast Delta A cho B
    Note over U1,U2: Ca 2 thiet bi dong bo hoan hao, khong mat du lieu
```

### 6.3. Sơ đồ Tuần tự: Trợ lý AI Hỏi đáp Kho Tri thức (RAG Pipeline)

```mermaid
sequenceDiagram
    actor User as Nguoi dung
    participant UI as AI Chat Panel
    participant AI as AI & RAG Service (NestJS)
    participant PG as PostgreSQL (pgvector)
    participant LLM as LLM API (Gemini / OpenAI)

    User->>UI: Dat cau hoi tren kho ghi chu
    UI->>AI: POST /api/v1/ai/ask (query + workspaceId)
    AI->>LLM: Chuyen cau hoi thanh Query Vector
    LLM-->>AI: Tra ve Query Vector
    AI->>PG: Tim Top-K chunk gan nhat (loc theo quyen truy cap cua User)
    PG-->>AI: Danh sach doan ghi chu + Note IDs
    AI->>LLM: Gui Prompt (Cau hoi + Ngu canh trich xuat)
    LLM-->>AI: Stream cau tra loi kem trich dan [[Note]]
    AI-->>UI: Hien thi cau tra loi + Link bam mo nhanh ghi chu nguon
```

### 6.4. Sơ đồ Vòng đời Ghi chú (State Diagram)

```mermaid
stateDiagram-v2
    [*] --> DraftLocal: Tao ghi chu moi
    DraftLocal --> Synced: Dong bo thanh cong len Server
    Synced --> OfflineDirty: Chinh sua khi mat mang
    OfflineDirty --> Syncing: Co mang tro lai
    Syncing --> Synced: Hop nhat CRDT thanh cong

    Synced --> Archived: Luu tru (Archive)
    Archived --> Synced: Khoi phuc tu Archive

    Synced --> Trashed: Xoa mem (Soft Delete)
    Archived --> Trashed: Xoa mem
    Trashed --> Synced: Khoi phuc (Restore)
    Trashed --> [*]: Xoa vinh vien (sau 30 ngay)
```

---

## 7. Thiết kế API Chính (REST + WebSocket)

| Nhóm API | Endpoint / Channel | Chức năng chính |
| :--- | :--- | :--- |
| **Auth** | `POST /api/v1/auth/login`, `refresh`, `2fa/verify` | Xác thực JWT, OAuth2, 2FA. |
| **Notes & Graph** | `GET/POST/PATCH /api/v1/notes`, `GET /api/v1/notes/:id/backlinks`, `GET /api/v1/workspaces/:id/graph` | CRUD ghi chú, lấy danh sách Backlinks, lấy dữ liệu Nodes & Edges cho Graph View. |
| **Search** | `GET /api/v1/search?q=...&mode=hybrid` | Tìm kiếm toàn văn (Meilisearch) + Ngữ nghĩa (`pgvector`). |
| **AI Assistant** | `POST /api/v1/ai/transform`, `POST /api/v1/ai/ask` | Tóm tắt/viết lại đoạn văn; Hỏi đáp RAG (streaming SSE). |
| **Attachments** | `POST /api/v1/attachments/presigned-url` | Upload trực tiếp ảnh/file lên Cloudflare R2 / S3. |
| **Sharing** | `POST /api/v1/notes/:id/share`, `GET /api/v1/public/notes/:token` | Chia sẻ nội bộ theo quyền & xuất bản Public Link. |
| **Realtime Sync** | `WSS /ws/sync/:workspaceId` | Kênh WebSocket truyền Yjs binary updates & Live Cursors. |

---

## 8. Lộ trình Phát triển Đề xuất (Implementation Roadmap)

```mermaid
flowchart LR
    P1["Giai doan 1: Core & Editor\n(Tuan 1 - 4)\nMonorepo, Auth, Next.js Block+MD Editor, Backlinks"]
    P2["Giai doan 2: Offline & Realtime\n(Tuan 5 - 8)\nYjs CRDT, IndexedDB, WebSocket Sync, Desktop Tauri"]
    P3["Giai doan 3: Mobile & Graph View\n(Tuan 9 - 12)\nReact Native App, SQLite Sync, WebGL Graph View, Share"]
    P4["Giai doan 4: AI RAG & Polish\n(Tuan 13 - 16)\npgvector RAG Q&A, Meilisearch, Export PDF/MD, E2E Test"]

    P1 --> P2 --> P3 --> P4
```

### Chi tiết các giai đoạn triển khai
1. **Giai đoạn 1 — Core & Hybrid Editor (Tuần 1–4):**
   - Khởi tạo Monorepo (Turborepo: `apps/web`, `apps/api`, `packages/shared`).
   - Xây dựng NestJS API + PostgreSQL + Auth (JWT/OAuth2).
   - Triển khai **Block Editor + Markdown** (TipTap/BlockNote) trên Next.js, hỗ trợ cú pháp `[[Backlinks]]` và quản lý Folder/Tag.
2. **Giai đoạn 2 — Offline-first, Realtime & Desktop (Tuần 5–8):**
   - Tích hợp **Yjs CRDT** + **IndexedDB** cho Web để đọc/ghi offline.
   - Xây dựng WebSocket Sync Gateway trên NestJS + Redis Pub/Sub hỗ trợ Live Cursors và đồng bộ đa thiết bị.
   - Đóng gói bản **Desktop App (Windows/macOS)** bằng Tauri.
3. **Giai đoạn 3 — Mobile App & Knowledge Graph (Tuần 9–12):**
   - Phát triển **Mobile App (React Native / Expo)** kết hợp SQLite local sync và tính năng Quick Capture.
   - Xây dựng **Graph View** (Local & Global Graph) bằng WebGL/Force-Graph.
   - Hoàn thiện phân quyền chia sẻ nhóm, Public Link và Version History.
4. **Giai đoạn 4 — AI Copilot, Search & Production (Tuần 13–16):**
   - Tích hợp **BullMQ Worker** + `pgvector` để tự động tạo embeddings khi ghi chú thay đổi.
   - Ra mắt **AI Q&A (RAG)**, gợi ý Tag/Backlink và tìm kiếm toàn văn với Meilisearch.
   - Hỗ trợ Import (Obsidian/Notion) & Export (Markdown/PDF), kiểm thử tải và bảo mật trước khi phát hành.

