# Báo cáo Rà soát Kiến trúc & Bảo mật (Pre-Mortem Audit)

> [!CAUTION]
> Tài liệu này đóng vai trò **kiểm toán kỹ thuật trước khi viết code** trên toàn bộ 4 bản đặc tả trước đó. Mục tiêu là phát hiện sớm các lỗi thiết kế kiến trúc, bẫy hiệu năng, và lỗ hổng bảo mật có thể gây **mất dữ liệu người dùng**, **rò rỉ thông tin chéo**, hoặc **đội chi phí sửa lỗi** khi đã triển khai.

---

## Phần 1: Các Lỗi Kiến trúc & Kỹ thuật Nghiêm trọng (Critical Flaws)

### 1. [CRITICAL] Xung đột Nguồn Sự Thật (Dual Source-of-Truth) giữa `yjsState` và `contentBlocks`
- **Hiện trạng trong thiết kế:** Bảng `Note` lưu đồng thời `yjsState` (binary CRDT), `contentBlocks` (JSONB), và `plainText`. Đồng thời có cả `PATCH /notes/:id` (REST) và `WSS /ws/sync` (Yjs).
- **Lỗi xảy ra khi chạy thật:**
  - Nếu Client A sửa qua WebSocket (Yjs) và Client B gọi `PATCH /notes/:id` (REST), dữ liệu hai bên sẽ **ghi đè và lệch pha nhau (Desync)**.
  - Nếu Server phải giải mã `yjsState` sang `contentBlocks`/`plainText` ngay trên WebSocket Gateway mỗi khi có người gõ, CPU/RAM của NestJS sẽ quá tải.
- **Cách khắc phục:**
  - Quy định **Single Source of Truth**: Mọi thay đổi nội dung ghi chú **chỉ đi qua Yjs**. REST `PATCH /notes/:id` chỉ được phép sửa metadata (`title`, `folderId`, `isPinned`).
  - Việc trích xuất `plainText` / `contentBlocks` từ `yjsState` để phục vụ Search & AI phải chạy **bất đồng bộ theo cơ chế debounce** (chỉ trích xuất sau 5–10 giây ngừng gõ hoặc khi đóng kết nối phòng) trong một Worker tách biệt.

### 2. [CRITICAL] Thiếu Giao thức Đồng bộ Offline cho Metadata (`Folder`, `Tag`, `Note.title`)
- **Hiện trạng trong thiết kế:** Chúng ta đã dùng Yjs CRDT cho *nội dung bên trong* mỗi ghi chú, nhưng phần *cây thư mục, thẻ, xóa/di chuyển ghi chú* vẫn dùng REST API thông thường kèm Sync Queue.
- **Lỗi xảy ra khi chạy thật:**
  - Khi mất mạng, người dùng tạo `Folder A`, tạo `Note 1` nằm trong `Folder A`, rồi gán `Tag X`. Nếu ở thiết bị khác `Folder A` đã bị xóa trước đó, khi có mạng trở lại, Sync Queue đẩy `POST /notes` với `folderId = Folder A` lên server -> Database báo lỗi `Foreign Key Constraint` -> **kẹt cứng toàn bộ hàng đợi đồng bộ** của thiết bị đó!
- **Cách khắc phục:**
  - Không dùng `DELETE` vật lý ngay lập tức cho `Folder`/`Tag`; mọi bảng đồng bộ đều phải có `deletedAt` (Tombstone) và `clientMutationId` (Idempotency Key).
  - Áp dụng **Delta Sync Protocol** (dựa trên `updatedAt` / Lamport timestamp) hoặc dùng Sync Engine chuyên dụng (như mô hình Replicache / PowerSync) cho cả Metadata, kèm quy tắc giải quyết xung đột (VD: nếu `Folder A` đã bị xóa thì `Note 1` tự động rơi về Root/Inbox thay vì lỗi).

### 3. [HIGH] Phình to Dữ liệu Yjs (Document Bloat) & Chậm Tải Trang
- **Hiện trạng trong thiết kế:** Lưu trực tiếp `yjsState` vô thời hạn.
- **Lỗi xảy ra khi chạy thật:** Yjs giữ lại toàn bộ lịch sử xóa/sửa (tombstones) để đảm bảo CRDT merge đúng. Một ghi chú dài sửa hàng nghìn lần có thể phình lên vài chục MB, làm nghẽn băng thông Mobile và treo trình duyệt khi mở.
- **Cách khắc phục:** Triển khai cơ chế **Yjs Compaction / Garbage Collection** định kỳ (chỉ chạy khi mọi client đã offline khỏi phòng đó hoặc tạo snapshot mới khi kích thước `yjsState` vượt ngưỡng, đồng thời lưu lịch sử vào `NoteVersion`).

### 4. [HIGH] Lỗi Bàn phím Tiếng Việt (IME) trên Mobile WebView (`apps/mobile`)
- **Hiện trạng trong thiết kế:** Dùng `packages/editor-core` (TipTap/ProseMirror) nhúng qua WebView trong React Native.
- **Lỗi xảy ra khi chạy thật:** Bộ gõ tiếng Việt (Telex/VNI trên iOS & Android) sử dụng cơ chế *Composition Events (IME)* rất nhạy cảm với DOM mutation của ProseMirror + Yjs. Rất dễ xảy ra lỗi **nhảy con trỏ, lặp từ hoặc mất dấu** khi gõ nhanh trên WebView, kèm độ trễ 300–800ms mỗi lần mount WebView mới.
- **Cách khắc phục:**
  - Phải kiểm thử IME tiếng Việt trên thiết bị thật iOS/Android ngay trong Tuần 2–3 trước khi chốt kiến trúc Mobile Editor.
  - Sử dụng kỹ thuật **WebView Pooling** (giữ sẵn 1 WebView chạy ngầm và chỉ đổi dữ liệu note) để mở ghi chú tức thì.

### 5. [HIGH] Bẫy Next.js SSR khi Đóng gói Desktop App bằng Tauri (`apps/desktop`)
- **Hiện trạng trong thiết kế:** `apps/desktop` (Tauri) trỏ `frontendDist` tới build của `apps/web` (Next.js).
- **Lỗi xảy ra khi chạy thật:** Tauri không có Node.js runtime bên trong. Nếu `apps/web` dùng bất kỳ tính năng Server-Side Rendering (SSR), Server Actions hay API Routes nào của Next.js, quá trình build Static Export (`output: 'export'`) cho Tauri sẽ **thất bại hoàn toàn**.
- **Cách khắc phục:** Tách rõ ranh giới trong `apps/web`: toàn bộ phần Workspace/Editor phải chạy 100% Client-Side (SPA), không gọi Server Actions; chỉ giữ phần Public Share (`public/[token]`) là SSR riêng cho bản Web.

---

## Phần 2: Các Lỗ hổng An toàn Thông tin & Nguy cơ Mất An toàn (Security Risks)

### 1. [CRITICAL] Tấn công SSRF qua tính năng Export PDF & Link Preview
- **Nguy cơ:** Trong đặc tả có tính năng **Export PDF** (thường dùng Puppeteer/Playwright trên Worker render HTML từ ghi chú sang PDF) và nhúng link/ảnh. Kẻ tấn công có thể chèn thẻ `<iframe src="http://169.254.169.254/latest/meta-data/">` hoặc `<img src="http://localhost:6379/...">` vào ghi chú rồi bấm Export PDF để **đọc trộm IAM Credentials, biến môi trường hoặc quét dịch vụ nội bộ trong VPC**.
- **Cách khắc phục:**
  - Khi render PDF trên Worker, **cấm tuyệt đối** mọi network request ra ngoài hoặc vào dải IP nội bộ (`127.0.0.0/8`, `10.0.0.0/8`, `169.254.169.254`, `::1`); chỉ cho phép load ảnh đã được proxy/lưu trên R2/S3 hợp lệ.
  - Mọi tính năng fetch URL bên ngoài (Web Clipper / Link Preview) phải chạy qua một **Out-bound Proxy** chặn DNS Rebinding và dải IP Private.

### 2. [CRITICAL] Rò rỉ Dữ liệu Chéo (Cross-Tenant Leak) khi Dùng PostgreSQL RLS với Connection Pool
- **Nguy cơ:** Đề xuất dùng **PostgreSQL Row-Level Security (RLS)** kết hợp Prisma. Prisma sử dụng Connection Pool (hoặc PgBouncer). Nếu set biến phiên `SET app.current_user_id` không nằm trong cùng một `prisma.$transaction` bằng `SET LOCAL`, hoặc kết nối bị trả về pool khi chưa reset, **request của User B có thể kế thừa quyền của User A và đọc trộm toàn bộ ghi chú của User A**.
- **Cách khắc phục:** Bắt buộc bọc mọi truy vấn RLS trong `prisma.$transaction` sử dụng `SET LOCAL` (tự động xóa khi kết thúc transaction), **VÀ** vẫn phải giữ điều kiện `WHERE workspaceId = ...` trong code ứng dụng (không ỷ lại hoàn toàn vào RLS).

### 3. [CRITICAL] Rò rỉ Ghi chú Bí mật qua Backlinks & Public Share Link
- **Nguy cơ:** Ghi chú A (riêng tư tuyệt đối) có gắn link tới `[[Ghi chú B]]` (được chia sẻ Public hoặc cho người ngoài). Nếu API `GET /notes/:id/backlinks` hoặc `GET /workspaces/:id/graph` không lọc lại quyền truy cập của *từng* `sourceNoteId`, người xem Ghi chú B sẽ **nhìn thấy tiêu đề và đoạn trích nội dung (`snippet`) của Ghi chú A bí mật**.
- **Cách khắc phục:**
  - Với Public Link (`public/[token]`): Tắt hoàn toàn Backlinks, Global Graph và danh sách thành viên Workspace; chỉ trả về duy nhất nội dung của ghi chú được chia sẻ.
  - Với cộng tác viên nội bộ: Mọi truy vấn `NoteLink` / `Graph` phải `JOIN` kiểm tra quyền trên cả `sourceNote` lẫn `targetNote`.

### 4. [HIGH] Mâu thuẫn Kiến trúc giữa E2EE Vault và Yjs CRDT / Khôi phục Khóa
- **Nguy cơ:**
  - Nếu một ghi chú bật **E2EE**, payload gửi qua WebSocket Yjs đã bị mã hóa thành chuỗi nhị phân vô nghĩa đối với Server. Lúc này NestJS Sync Gateway **không thể** chạy `Y.applyUpdate()` để merge trên server như mô tả trong Sequence Diagram cũ, mà phải hoạt động như một **Dumb Relay** (chỉ chuyển tiếp gói tin mã hóa cho các client tự merge).
  - Trong **Team Workspace**, nếu Admin xóa một thành viên, thành viên đó vẫn giữ bản copy cục bộ và khóa giải mã cũ nếu không có cơ chế **Key Rotation**.
  - Với người dùng cá nhân, nếu quên Master Password của E2EE Vault mà không có **Recovery Key**, toàn bộ dữ liệu sẽ mất vĩnh viễn.
- **Cách khắc phục:** Tách rõ luồng Sync của E2EE Note (Server chỉ lưu encrypted blob + vector clock, không parse text/links/AI), bổ sung màn hình tạo **24-word / Hex Recovery Key** khi bật Vault, và giới hạn E2EE ở mức *Personal Vault* trong Giai đoạn 1–2 trước khi làm *Team E2EE Key Rotation* ở giai đoạn sau.

---

## Phần 3: Các Điểm Còn Thiếu Sót Trước Khi Bắt Đầu Code (Missing Specs)

1. **Chiến lược Migration cho Local DB (IndexedDB / SQLite):** Chưa có quy trình nâng cấp schema an toàn trên thiết bị người dùng (VD: từ app v1.0 lên v1.1) khi trong máy họ đang chứa hàng nghìn ghi chú chưa đồng bộ.
2. **Quản lý Hạn mức & Chống Đốt Tiền API AI (Quota & Billing Guard):** Chưa có bảng `UsageQuota` để giới hạn số lượng Embedding / AI Q&A tokens mỗi ngày/tháng cho từng User/Workspace, dễ bị tấn công spam AI gây cạn ngân sách LLM.
3. **Dọn dẹp File Mồ côi (Orphaned Attachments Garbage Collector):** Người dùng upload ảnh qua Presigned URL rồi xóa ảnh khỏi editor hoặc không lưu -> cần Cronjob đối chiếu giữa `Attachment` trong DB và tham chiếu thực tế trong `Note` để xóa file rác trên Cloudflare R2/S3 sau 7–30 ngày.
4. **Quy tắc Xung đột Xóa vs Sửa (Delete vs Edit Race Condition):** Cần chốt rõ: nếu Thiết bị A xóa Note vào Trash lúc 10:00, nhưng Thiết bị B đang offline sửa Note đó lúc 10:05 rồi online lại lúc 10:10 -> hệ thống sẽ ưu tiên khôi phục Note kèm bản sửa của B (tránh mất công sức viết) hay giữ trạng thái Trash?
5. **Kế hoạch Kiểm thử Tự động cho CRDT & Bảo mật:** Thiếu test suite kiểm tra **CRDT Convergence** (giả lập 2–3 client sửa offline ngẫu nhiên rồi merge phải ra kết quả giống hệt nhau 100%) và test tự động kiểm tra **IDOR / Cross-tenant Isolation**.

---

## Bảng Tổng hợp Hành động Cần Bổ sung Ngay

| Mức độ | Vấn đề | Hành động cần chốt trước khi code |
| :--- | :--- | :--- |
| **CRITICAL** | Dual Source-of-Truth (`Yjs` vs `REST`) | Chốt Yjs là nguồn duy nhất cho nội dung; Worker debounce để index Search/AI. |
| **CRITICAL** | Offline Sync cho `Folder` / `Tag` | Thiết kế Delta Sync + Tombstones (`deletedAt`) thay cho REST CRUD thuần. |
| **CRITICAL** | SSRF khi Export PDF / Preview Link | Chặn toàn bộ IP Private/Metadata trong Worker & Media Proxy. |
| **CRITICAL** | Cross-tenant Leak (RLS + Pool) & Backlinks | Dùng `SET LOCAL` trong Transaction + lọc quyền chặt trên `sourceNoteId`. |
| **HIGH** | IME Tiếng Việt trên Mobile WebView & Tauri SSR | Test IME thực tế sớm; ép `apps/web` chạy CSR cho phần Workspace. |
| **MEDIUM** | Quota AI, Orphan Files & Local Migration | Bổ sung bảng `UsageQuota`, Cron dọn S3/R2, và `schema_version` cho Local DB. |

