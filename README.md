# NoteFlow — Hybrid Notion + Obsidian (Collaborative Second Brain)

Nền tảng ghi chú đa nền tảng kết hợp trải nghiệm trực quan dễ dùng cho người phổ thông (thanh công cụ 1 chạm, phân loại thư mục theo bảng 26 màu + màu tự chọn) với sức mạnh liên kết tri thức (Knowledge Graph, Backlinks) và bảo mật nhiều lớp.

## Tính năng chính trong bản Demo
- **Trình soạn thảo trực quan:** Thanh công cụ 1 chạm (Tiêu đề lớn/nhỏ, Việc cần làm, Danh sách, Ghi chú nổi bật, Trích dẫn, Đường kẻ, Liên kết ghi chú), xóa hết tiêu đề không tự ép thành `Untitled`.
- **Quản lý Thư mục & Thùng rác:** Tạo thư mục mượt mà với bảng **26 màu có sẵn + bảng màu tự chọn**, xóa thư mục vào Thùng rác, khôi phục hoặc **xóa hoàn toàn các thư mục trong thùng rác**.
- **Knowledge Graph & Ghi chú liên quan:** Biểu đồ tri thức tương tác (Local / Global) và danh sách các ghi chú liên quan (Backlinks).
- **Offline-first & Realtime Sync:** Lưu cục bộ (`IndexedDB` / `localStorage`), Delta Sync Metadata (`Edit-wins-over-Delete`), và đồng bộ WebSocket (`ws://localhost:4000/ws/sync`).
- **Bảo mật nhiều lớp:** Băm mật khẩu `scrypt` + salt, JWT Access Token (lưu RAM) + Refresh Token Rotation (Reuse Detection), IDOR/Workspace Guard, chống XSS/SSRF, Audit Logs, và **E2EE Locked Vault (`AES-256-GCM`)** mã hóa ngay trên trình duyệt.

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

## Cách chạy Demo

```bash
npm install
npm run dev
```

- **Web App:** http://localhost:3000
- **API & WebSocket:** http://localhost:4000
- **Tài khoản Demo mặc định:** `demo@noteflow.app` / `Demo@123456` (hoặc bấm nút **Đăng nhập nhanh Tài khoản Demo** trên màn hình Login).

## Kiểm thử
```bash
npm test
npm run build
```
