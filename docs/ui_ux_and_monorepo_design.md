# Thiết kế UI/UX & Cấu trúc Thư mục Monorepo

> [!NOTE]
> Tài liệu này tiếp nối bản đặc tả [note_app_specification.md](./note_app_specification.md), tập trung vào **trải nghiệm người dùng (UI/UX)** trên Web/Desktop/Mobile và **kiến trúc mã nguồn Monorepo** (chưa đi vào viết source code).

---

## Phần 1: Thiết kế UI/UX (User Interface & Experience)

### 1.1. Ngôn ngữ Thiết kế (Design System)
- **Triết lý:** *"Calm & Focused"* — Giao diện tối giản, không gây xao nhãng khi viết (như Notion), nhưng sắc nét và tối ưu cho điều hướng bàn phím/liên kết tri thức (như Obsidian).
- **Chế độ màu sắc (Theming):**
  - **Light Mode:** Nền chính `#FFFFFF`, Sidebar `#F7F7F5`, Chữ chính `#1F2328`, Đường viền mảnh `#E5E7EB`.
  - **Dark Mode:** Nền chính `#121214`, Sidebar `#18181B`, Chữ chính `#E4E4E7`, Đường viền `#27272A`.
  - **Màu nhấn (Accent):** Indigo/Violet (`#6366F1` cho nút chính, liên kết `[[Backlink]]` và các node nổi bật trên Graph View).
- **Typography:**
  - **UI & Văn bản:** `Inter` hoặc `Plus Jakarta Sans` (dễ đọc tiếng Việt có dấu).
  - **Code & Markdown:** `JetBrains Mono` (hỗ trợ ligatures).
  - **Độ rộng vùng đọc (Reading Width):** Giới hạn mặc định `720px` căn giữa (có nút bật/tắt Full-width cho bảng lớn hoặc canvas).

### 1.2. Phím tắt Cốt lõi (Keyboard-First Experience)
| Phím tắt | Hành động |
| :--- | :--- |
| `Ctrl/Cmd + K` | Mở **Command Palette** (Tìm nhanh ghi chú, chuyển Workspace, chạy lệnh) |
| `/` | Mở **Slash Menu** chèn Block (Heading, Checklist, Code, LaTeX, Table...) |
| `[[` | Mở popup gợi ý liên kết tới ghi chú khác (**Backlink**) |
| `Ctrl/Cmd + G` | Bật/tắt **Graph View** (Local hoặc Global) |
| `Ctrl/Cmd + J` | Mở thanh **AI Copilot** (Hỏi đáp RAG hoặc tóm tắt ghi chú đang mở) |
| `Ctrl/Cmd + \` | Ẩn/hiện Sidebar trái để tập trung viết (Zen Mode) |

### 1.3. Bố cục Màn hình Chính (Web & Desktop App)

```text
+------------------+------------------------------------------+--------------------+
|  LEFT SIDEBAR    |               MAIN CANVAS                |   RIGHT DRAWER     |
|  (Collapsible)   |                                          |   (Contextual)     |
+------------------+------------------------------------------+--------------------+
| [Workspace v]    | < Thu muc / Ghi chu A    [Sync: Da luu]  | [Graph][AI][Info]  |
| [Q Tim kiem ^K]  |                          [Share] [...]   |--------------------+
|                  |------------------------------------------|                    |
| * Yeu thich      |                                          |  (Local Graph)     |
|   - Ke hoach Q4  |  # Tieu de Ghi chu                       |     (o)---(o)      |
|                  |  [Tags: #du-an #ai]  [Cap nhat: 2p truoc]|      |     /       |
| > Thu muc        |                                          |     (*)---(o)      |
|   v Du an X      |  Day la doan van ban ho tro Markdown     |                    |
|     - Ghi chu A  |  va lien ket [[Ghi chu B]]...            |  ----------------  |
|     - Ghi chu B  |                                          |  AI Copilot:       |
|   > Tai lieu     |  [ ] Checklist viec can lam              |  "Tom tat ghi chu" |
|                  |  +------------------------------------+  |  [Nhap cau hoi...] |
| # The (Tags)     |  | / Go lenh hoac [[ de lien ket      |  |                    |
|                  |  +------------------------------------+  |                    |
| [Graph Toan cuc] |------------------------------------------|                    |
| [Thung rac]      |  v 3 Backlinks (Duoc nhac den tai:)      |                    |
+------------------+------------------------------------------+--------------------+
```

**Chi tiết 3 vùng chức năng:**
1. **Left Sidebar (240px–280px, kéo thả đổi kích thước):**
   - Chuyển đổi nhanh Personal / Team Workspace.
   - Cây thư mục (drag & drop để sắp xếp), danh sách Tags lồng nhau (`#hoc-tap/ai`), nút mở Global Graph View và Thùng rác.
2. **Main Canvas (Linh hoạt):**
   - **Topbar:** Breadcrumb vị trí ghi chú, chỉ báo trạng thái đồng bộ trực tiếp (`Synced` xanh / `Syncing` xoay / `Offline` vàng), avatar cộng tác viên đang xem, nút `Share`.
   - **Editor:** Tiêu đề, thanh Properties (Tags, ngày tạo), vùng soạn thảo Block + Markdown.
   - **Backlinks Footer:** Thu gọn/mở rộng ở cuối trang, hiển thị đoạn trích ngữ cảnh từ các ghi chú khác có trỏ tới trang này.
3. **Right Drawer (320px, đóng mở theo nhu cầu):**
   - Chứa các tab chuyển đổi: **Local Graph** (xem mạng lưới liên kết quanh ghi chú hiện tại), **AI Copilot** (chat RAG kèm trích dẫn nguồn), **Comments** (bình luận theo block), và **Outline** (mục lục H1–H3).

### 1.4. Thiết kế Trải nghiệm Mobile (iOS & Android)
- **Bottom Navigation Bar (4 mục + 1 nút nổi):**
  - `Trang chủ` (Ghi chú gần đây & Yêu thích) | `Thư mục` | **`+` (Quick Capture)** | `Graph & Tags` | `AI / Tìm kiếm`.
- **Quick Capture:** Bấm nút `+` từ bất kỳ đâu để mở ngay trình ghi chú nhanh (hỗ trợ gõ text, checklist, chụp ảnh hoặc ghi âm chuyển thành văn bản) mà không cần chờ chọn thư mục.
- **Toolbar trên bàn phím ảo:** Khi đang gõ, một thanh công cụ cuộn ngang xuất hiện ngay trên bàn phím gồm các nút chạm nhanh: `[[` (Link), `/` (Block), `Checkbox`, `B/I`, `Thụt lề`, `Đính kèm ảnh`.

### 1.5. Sơ đồ Điều hướng Màn hình (Navigation Map)

```mermaid
flowchart LR
    Splash["Man hinh Khoi dong\n(Doc Local DB)"] --> Auth{"Da dang nhap?"}
    Auth -->|"Chua"| Login["Dang nhap / Dang ky / OAuth"]
    Auth -->|"Roi"| Home["Workspace Chinh\n(Sidebar + Editor)"]
    Login --> Home

    Home --> Command["Command Palette (Ctrl+K)\nTim kiem & Lenh nhanh"]
    Home --> NoteEdit["Trinh soan thao Ghi chu\n(Block + Markdown + Backlinks)"]
    Home --> GlobalGraph["Global Graph View\n(WebGL Toan mang luoi)"]
    Home --> Settings["Cai dat\n(Tai khoan, Theme, Offline, Export)"]

    NoteEdit --> LocalGraph["Right Drawer: Local Graph"]
    NoteEdit --> AIChat["Right Drawer: AI Copilot (RAG)"]
    NoteEdit --> ShareModal["Modal Chia se & Phan quyen"]
    NoteEdit --> HistoryModal["Lich su Phien ban (Diff)"]
```

---

## Phần 2: Cấu trúc Thư mục Monorepo (Turborepo + pnpm)

Để tối ưu việc **dùng chung logic giữa Web, Desktop (Tauri), Mobile (React Native) và Backend (NestJS)**, dự án sử dụng kiến trúc **Monorepo** quản lý bởi **Turborepo** và **pnpm workspaces**.

### 2.1. Cây Thư mục Chi tiết

```text
note-platform/
├── .github/
│   └── workflows/                 # CI/CD (Lint, Test, Build Web/API/Desktop/Mobile)
├── apps/
│   ├── web/                       # Next.js App Router (Web App chính)
│   │   ├── src/
│   │   │   ├── app/               # (auth) & (workspace) chạy 100% CSR để Tauri build được Static Export; public/[token] chạy SSR trên Web
│   │   │   ├── components/        # Sidebar, Topbar, GraphCanvas, AIChatPanel
│   │   │   ├── hooks/             # useSync, useOfflineStore, useShortcuts
│   │   │   └── lib/               # API client, IndexedDB init
│   │   └── package.json
│   │
│   ├── desktop/                   # Tauri App (Windows & macOS)
│   │   ├── src-tauri/             # Rust backend (System tray, Global shortcuts, FS)
│   │   │   ├── src/
│   │   │   ├── Cargo.toml
│   │   │   └── tauri.conf.json    # Trỏ frontendDist tới static export (out/) của apps/web
│   │   └── package.json
│   │
│   ├── mobile/                    # React Native (Expo) cho iOS & Android
│   │   ├── src/
│   │   │   ├── app/               # Expo Router (Tabs: Home, Folders, QuickCapture, Graph)
│   │   │   ├── components/        # Pre-warmed WebView Pool (EditorWebViewBridge + IME Tiếng Việt), MobileToolbar
│   │   │   └── db/                # SQLCipher local adapter + schema migrations
│   │   ├── app.json
│   │   └── package.json
│   │
│   └── api/                       # NestJS Backend Server
│       ├── src/
│       │   ├── modules/
│       │   │   ├── auth/          # JWT, OAuth2, 2FA
│       │   │   ├── workspaces/    # Workspace & Member RBAC
│       │   │   ├── notes/         # CRUD Notes, Folders, Tags, Backlinks
│       │   │   ├── graph/         # Tinh toan Nodes/Edges cho Graph View
│       │   │   ├── sync/          # WebSocket Gateway (Yjs + Redis Pub/Sub)
│       │   │   ├── search/        # Meilisearch indexer & query
│       │   │   ├── ai/            # RAG Pipeline (pgvector + Gemini/OpenAI)
│       │   │   └── attachments/   # Presigned URL (Cloudflare R2 / S3)
│       │   ├── prisma/            # Schema & Migrations (PostgreSQL + pgvector)
│       │   └── main.ts
│       └── package.json
│
├── packages/
│   ├── editor-core/               # Dung chung TipTap/ProseMirror extensions
│   │   ├── src/
│   │   │   ├── extensions/        # SlashCommand, WikiLink ([[...]]), KaTeX, CodeBlock
│   │   │   ├── markdown/          # Chuyen doi qua lai JSON Blocks <-> Markdown
│   │   │   └── yjs/               # Cau hinh Yjs Collaboration & Cursor
│   │   └── package.json
│   │
│   ├── sync-engine/               # Logic Offline-first & Sync Queue dùng chung
│   │   ├── src/
│   │   │   ├── adapters/          # StorageAdapter (IndexedDB cho Web, SQLCipher cho Mobile)
│   │   │   ├── migrations/        # Local DB schema_version migrations khi nâng cấp app
│   │   │   ├── queue/             # Metadata Delta SyncQueue & Idempotent Retry
│   │   │   └── ws-client/         # Yjs WebSocket Provider (hỗ trợ cả E2EE Dumb Relay)
│   │   ├── tests/                 # CRDT Convergence & Offline Conflict test suite
│   │   └── package.json
│   │
│   ├── shared-types/              # TypeScript Interfaces, Zod Schemas, Constants
│   │   ├── src/
│   │   │   ├── dto/               # Request/Response DTOs giua API & Clients
│   │   │   ├── graph.ts           # GraphNode, GraphEdge types
│   │   │   └── permissions.ts     # RBAC Roles & Permissions
│   │   └── package.json
│   │
│   ├── ui/                        # Design System & UI Components (Tailwind/Radix)
│   ├── eslint-config/             # Cau hinh ESLint dung chung
│   └── tsconfig/                  # Cau hinh TypeScript base cho Web, Node, RN
│
├── docker-compose.yml             # PostgreSQL (pgvector), Redis, Meilisearch cho local dev
├── pnpm-workspace.yaml            # Khai bao apps/* va packages/*
├── turbo.json                     # Pipeline build, dev, lint, test song song
└── package.json
```

### 2.2. Sơ đồ Phụ thuộc giữa các Packages (Monorepo Dependency Graph)

```mermaid
flowchart TD
    Web["apps/web (Next.js)"]
    Desktop["apps/desktop (Tauri)"]
    Mobile["apps/mobile (React Native)"]
    API["apps/api (NestJS)"]

    UI["packages/ui"]
    Editor["packages/editor-core"]
    Sync["packages/sync-engine"]
    Types["packages/shared-types"]

    Desktop -->|"Boc giao dien"| Web

    Web --> UI
    Web --> Editor
    Web --> Sync
    Web --> Types

    Mobile --> Editor
    Mobile --> Sync
    Mobile --> Types

    API --> Types
    Editor --> Types
    Sync --> Types
    UI --> Types
```

### 2.3. Lợi ích của Cấu trúc Monorepo này
1. **Đồng bộ kiểu dữ liệu tuyệt đối:** Sửa một trường dữ liệu trong `packages/shared-types` sẽ tự động kiểm tra lỗi TypeScript ở cả Backend (`apps/api`) lẫn Frontend (`apps/web`, `apps/mobile`).
2. **Tái sử dụng Trình soạn thảo (`editor-core`):** Các extension phức tạp như cú pháp `[[Backlink]]`, Markdown shortcut, Slash command `/` và Yjs CRDT chỉ cần viết **một lần**, dùng cho cả Web, Desktop (Tauri) và Mobile (nhúng qua WebView Bridge mượt mà).
3. **Phát triển độc lập nhưng nhất quán:** `docker-compose.yml` ở thư mục gốc giúp cả team dựng nhanh PostgreSQL (`pgvector`), Redis và Meilisearch chỉ bằng một lệnh để chạy toàn bộ hệ thống ở local.

