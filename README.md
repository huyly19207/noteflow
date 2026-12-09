# NoteFlow — Hybrid Notion + Obsidian (Collaborative Second Brain)

Nền tảng ghi chú đa nền tảng kết hợp trải nghiệm trực quan dễ dùng cho người phổ thông (thanh công cụ 1 chạm, phân loại thư mục theo bảng 26 màu + màu tự chọn) với sức mạnh liên kết tri thức (Knowledge Graph, Backlinks) và bảo mật nhiều lớp.

## Tính năng chính
- **Trình soạn thảo Block Editor nâng cao:** Thanh công cụ 1 chạm + Slash Command (`/`) hỗ trợ Tiêu đề, Todo, Bullet, **Toggle List**, **Bảng dữ liệu tương tác (Table)**, **Code Block (highlight màu + Copy)**, **Công thức toán LaTeX/KaTeX**, **Sơ đồ Mermaid (strict safe)**, **Hình ảnh (URL an toàn / upload qua Attachment API)**, Callout, Quote, Divider, **kéo-thả sắp xếp block (Drag & Drop)** và liên kết `[[WikiLink]]`.
- **Quản lý Thư mục & Thùng rác:** Tạo thư mục mượt mà với bảng **26 màu có sẵn + bảng màu tự chọn**, xóa thư mục vào Thùng rác, khôi phục hoặc xóa hoàn toàn.
- **Knowledge Graph & Ghi chú liên quan:** Biểu đồ tri thức tương tác (Local / Global) và danh sách Backlinks lọc quyền chặt chẽ.
- **Offline-first (`IndexedDB`) & Realtime Yjs CRDT Sync:** Lưu snapshot workspace + trạng thái nhị phân Yjs trực tiếp trong **IndexedDB** (`OfflineIndexedDBStore`), đồng bộ Delta Metadata (`Edit-wins-over-Delete`), giao thức nhị phân **Yjs WebSocket** (`SYNC_STEP_1/2`, `YJS_UPDATE`, **Live Awareness**, Yjs Compaction, và **E2EE Dumb Relay**).
- **Trợ lý AI Copilot (RAG + `pgvector`) & Tìm kiếm Lai (Hybrid Search):** Tìm kiếm toàn văn tiếng Việt có dấu/không dấu (**Meilisearch** + `pgvector` RRF), hỏi đáp RAG stream **SSE** kèm trích dẫn `[[Tên ghi chú]]` (tích hợp `@google/genai` với `gemini-4-hydrogen` & `gemini-embedding-001` khi có `GEMINI_API_KEY`, kèm local semantic fallback khi chạy cục bộ), AI Transform (Tóm tắt, Action Items, Gợi ý `#tag`) và tuân thủ chặt RBAC + cô lập kho E2EE.
- **Import / Export an toàn:** Nhập hàng loạt file `.md` (Obsidian Vault kèm frontmatter tags & `[[WikiLinks]]`), xuất Markdown và HTML/PDF chống XSS & chặn SSRF (`127.0.0.1`, `169.254.169.254`, Private RFC1918).
- **Bảo mật nhiều lớp & Core Backend PostgreSQL + Prisma:** Lưu trữ PostgreSQL (`pgvector`) qua Prisma (có JSON fallback), băm mật khẩu `scrypt` + salt, JWT + Refresh Token Rotation (Reuse Detection), Team Workspace RBAC (`OWNER`/`ADMIN`/`MEMBER`), Version History, Presigned Attachments, Audit Logs và **E2EE Locked Vault (`AES-256-GCM`)**.

## Cấu trúc Monorepo
- `apps/web` — Next.js App Router (CSR Workspace tương thích Tauri Static Export + chế độ xem App Mobile).
- `apps/api` — Backend TypeScript (REST API + WebSocket Yjs Sync + Audit Logs + Prisma PostgreSQL/pgvector schema).
- `apps/desktop` — Cấu hình Tauri Desktop (Windows/macOS).
- `apps/mobile` — Khung React Native (Expo) tái sử dụng `@note/shared-types` & `@note/sync-engine`.
- `packages/shared-types` — Zod schemas, TypeScript DTOs, RBAC & Sync types.
- `packages/editor-core` — WikiLink parser, Tag extractor, Markdown/Block helpers, XSS Sanitizer.
- `packages/sync-engine` — Yjs CRDT helpers, Offline Storage Adapter, Delta Sync Queue, E2EE AES-256-GCM Web Crypto.
- `docs/` — Bộ tài liệu đặc tả hệ thống, UI/UX, Schema/API, Kiến trúc Bảo mật & Báo cáo rà soát kỹ thuật.

## Tài liệu Đặc tả (`docs/`)
- [Đặc tả Tổng thể Hệ thống](./docs/note_app_specification.md)
- [Thiết kế UI/UX & Cấu trúc Monorepo](./docs/ui_ux_and_monorepo_design.md)
- [Thiết kế Schema Prisma & API Contract](./docs/schema_and_api_contract.md)
- [Kiến trúc Bảo mật Đa lớp](./docs/security_architecture_spec.md)
- [Báo cáo Rà soát Kiến trúc & Bảo mật](./docs/architecture_security_audit.md)

## Cách chạy (PostgreSQL + Prisma hoặc JSON Fallback)

1. Khởi chạy PostgreSQL (`pgvector`, cổng `5433`) và đẩy schema Prisma:
```bash
cp apps/api/.env.example apps/api/.env
docker compose up -d postgres
npm install
npm run db:generate
npm run db:push
npm run db:seed
npm run dev
```

> Lưu ý: Mặc định `STORAGE_DRIVER=auto` sẽ tự động kết nối PostgreSQL qua Prisma khi `DATABASE_URL` khả dụng, và tự chuyển về JSON fallback cục bộ nếu không bật Docker.

- **Web App:** http://localhost:3000
- **API & WebSocket:** http://localhost:4000 (kiểm tra driver đang chạy tại `GET /api/v1/health`)
- **Tài khoản Demo mặc định:** `demo@noteflow.app` / `Demo@123456` (hoặc bấm nút **Đăng nhập nhanh Tài khoản Demo** trên màn hình Login).

## Kiểm thử & Đóng gói Đa nền tảng
```bash
# Chạy toàn bộ unit + integration + security + SQLite tests
npm test

# Build Web + API + Packages
npm run build

# Xuất gói static bundle cho Desktop App (Tauri v2 -> apps/web/out)
npm run build:tauri

# Đóng gói bộ cài Windows/macOS (yêu cầu đã cài Rustup/Cargo)
npm run build --prefix apps/desktop

# Chạy Mobile App (Expo Go / Android / iOS)
cd apps/mobile && npm install && npm start
```
