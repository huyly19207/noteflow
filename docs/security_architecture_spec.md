# Đặc tả Kiến trúc Bảo mật Toàn diện (Security & Privacy Hardening)

> [!IMPORTANT]
> Với một ứng dụng ghi chú chứa dữ liệu cá nhân, tài liệu nội bộ và kết nối AI, bảo mật phải được thiết kế theo nguyên tắc **Phòng thủ nhiều lớp (Defense-in-Depth)** và **Zero Trust** — giả định mọi lớp đều có thể bị tấn công và luôn xác thực ở từng ranh giới.

---

## 1. Sơ đồ Kiến trúc Phòng thủ Nhiều lớp (Defense-in-Depth)

```mermaid
flowchart TD
    Attacker["Ke tan cong / Ben thu 3"] -.->|"DDoS / Bot / Scan"| Edge
    User["Nguoi dung hop le\n(Web / Desktop / Mobile)"] -->|"TLS 1.3 + Pinning"| Edge

    subgraph Edge["Lop 1: Bien & Mang (Edge Security)"]
        WAF["Cloudflare WAF & DDoS Protection"]
        RateLimit["Rate Limiter & Bot Management"]
        WAF --> RateLimit
    end

    subgraph App["Lop 2: Ung dung & Xac thuc (API / WS)"]
        AuthGuard["JWT + OAuth2 PKCE + 2FA/Passkey"]
        RBAC["RBAC & IDOR Guard (Workspace/Note)"]
        Sanitizer["Input Validation (Zod) & Anti-XSS"]
        AuthGuard --> RBAC --> Sanitizer
    end

    subgraph Features["Lop 3: Bao mat Tinh nang Dac thu"]
        WSSec["WebSocket Yjs Room Auth & Frame Limit"]
        UploadSec["Presigned URL + Magic Bytes + ClamAV"]
        AISec["AI RAG Tenant Isolation & PII Scrub"]
    end

    subgraph Data["Lop 4: Du lieu & Ha tang (Private VPC)"]
        PG[("PostgreSQL (RLS + AES-256)")]
        E2EE["Client-side E2EE Vault (AES-256-GCM)"]
        Audit["Immutable Audit Logs & SIEM"]
        Secrets["KMS / Secrets Manager"]
    end

    Edge --> App
    App --> Features
    Features --> Data
    App --> Audit
```

---

## 2. Bảo mật Tài khoản & Phiên Đăng nhập (Auth & Session Hardening)

### 2.1. Chống đánh cắp mật khẩu & Brute-force
- **Lưu trữ mật khẩu:** Bắt buộc dùng thuật toán **Argon2id** (kháng GPU/ASIC) kèm salt ngẫu nhiên riêng cho từng user; tuyệt đối không dùng MD5, SHA-256 hay bcrypt yếu.
- **Chống Brute-force / Credential Stuffing:**
  - Rate limit theo IP + Email (tối đa 5 lần sai/phút), áp dụng Exponential Backoff và kích hoạt Turnstile/CAPTCHA khi phát hiện bất thường.
  - Kiểm tra mật khẩu đăng ký với danh sách mật khẩu từng bị lộ (HaveIBeenPwned k-Anonymity API — không gửi mật khẩu thật ra ngoài).
- **Xác thực đa yếu tố (MFA):** Hỗ trợ **Passkeys (WebAuthn / FIDO2)** (chống Phishing tuyệt đối) và **TOTP (Google/Microsoft Authenticator)** + mã dự phòng dùng 1 lần.
- **OAuth2 an toàn:** Dùng luồng **Authorization Code Flow + PKCE** và kiểm tra `state` để chống CSRF khi đăng nhập Google/GitHub/Apple.

### 2.2. Quản lý Token & Phát hiện Đánh cắp Phiên (Refresh Token Rotation)
- **Web App:** Không lưu JWT trong `localStorage` (dễ bị XSS đọc trộm). Lưu **Access Token** ngắn hạn (15 phút) trong bộ nhớ RAM và **Refresh Token** trong cookie `HttpOnly; Secure; SameSite=Strict`.
- **Mobile / Desktop:** Lưu Refresh Token trong vùng bảo mật phần cứng (**iOS Keychain**, **Android Keystore**, **Windows DPAPI / macOS Keychain** qua Tauri).
- **Reuse Detection (Phát hiện tái sử dụng Token):** Nếu kẻ tấn công lấy cắp Refresh Token và sử dụng lại một token đã xoay vòng, hệ thống lập tức **thu hồi toàn bộ phiên đăng nhập** của user đó và gửi email cảnh báo.

```mermaid
sequenceDiagram
    actor User as Nguoi dung hop le
    actor Hacker as Ke tan cong (da trom RT1)
    participant API as Auth Service (NestJS)
    participant Redis as Token Family Store

    User->>API: Refresh bang RT1
    API->>Redis: Danh dau RT1 da dung, cap RT2
    API-->>User: Tra ve AT2 + RT2

    Note over Hacker,API: Ke tan cong thu dung lai RT1
    Hacker->>API: Refresh bang RT1
    API->>Redis: Phat hien RT1 da bi su dung (Reuse!)
    API->>Redis: Thu hoi TOAN BO Token Family (RT2 cung bi huy)
    API-->>Hacker: 401 Unauthorized + Lock Session
    API-->>User: Gui Email/Push canh bao dang nhap la
```

---

## 3. Bảo mật Dữ liệu Ghi chú & Tùy chọn Mã hóa Đầu cuối (E2EE)

### 3.1. Mô hình Bảo mật 2 Tầng cho Ghi chú
Vì tính năng **AI RAG** và **Meilisearch** cần đọc nội dung văn bản trên server, hệ thống cung cấp 2 chế độ để người dùng chủ động lựa chọn:

| Chế độ | Cơ chế mã hóa | Tính năng hỗ trợ | Mục đích |
| :--- | :--- | :--- | :--- |
| **Standard Workspace** | TLS 1.3 (truyền tải) + AES-256 at rest (DB/S3) | Đầy đủ: AI RAG, Meilisearch, Web/Mobile Sync | Ghi chú làm việc, học tập, cộng tác nhóm |
| **Locked Vault / E2EE Notes** | **Zero-Knowledge Client-side:** Dẫn xuất khóa từ Master Password (Argon2id), mã hóa bằng **AES-256-GCM** ngay trên thiết bị trước khi gửi. Bắt buộc tạo **24-word / Hex Recovery Key** khi khởi tạo. | Offline Sync qua **Yjs Dumb Relay** (server chỉ chuyển tiếp binary đã mã hóa, client tự merge), Backlinks nội bộ — **Không gửi lên AI/Meilisearch**. Phạm vi Giai đoạn 1–3: **Personal Vault** (chưa hỗ trợ Team Key Rotation). | Mật khẩu, nhật ký riêng tư, tài liệu tối mật |

### 3.2. Bảo mật Bộ nhớ Cục bộ (Offline-first Client Storage)
- **Mobile (React Native):** Mã hóa file SQLite bằng **SQLCipher** với khóa lưu trong iOS Keychain / Android Keystore; hỗ trợ khóa app bằng FaceID/TouchID.
- **Desktop (Tauri):** Cấu hình **CSP nghiêm ngặt**, tắt các API Rust không cần thiết (Principle of Least Privilege), mã hóa dữ liệu nhạy cảm bằng OS Keyring.
- **Web (IndexedDB):** Tự động xóa sạch IndexedDB và Cache khi người dùng bấm **Đăng xuất** hoặc khi nhận lệnh thu hồi phiên từ xa (tránh lộ dữ liệu trên máy tính công cộng).

---

## 4. Chống Tấn công Web, API, WebSocket & Tính năng Đặc thù

### 4.1. Chống Stored XSS trong Trình soạn thảo (Rủi ro cao nhất của App Note)
Ứng dụng cho phép gõ Markdown, nhúng code, LaTeX, Mermaid và chia sẻ Public Link — đây là mục tiêu hàng đầu của tấn công **Stored XSS** (chèn `<script>` hoặc `onerror=` để cướp phiên người khác khi họ mở link chia sẻ).
- **Giải pháp:**
  - TipTap/ProseMirror chỉ cho phép render các Node/Mark nằm trong **Schema Whitelist**.
  - Mọi HTML/SVG sinh ra (như Mermaid diagram hoặc preview) đều phải đi qua **DOMPurify** trước khi gắn vào DOM.
  - Chặn các URL nguy hiểm (`javascript:`, `data:text/html`) trong link và ảnh.
  - Áp dụng **Content-Security-Policy (CSP)** nghiêm ngặt: `default-src 'self'; script-src 'self' 'nonce-...'; object-src 'none'; frame-ancestors 'none'`.

### 4.2. Chống IDOR, Rò rỉ Backlinks & An toàn PostgreSQL RLS
- Mọi truy vấn API (`GET /notes/:id`, `PATCH /folders/:id`, `GET /graph`, `GET /backlinks`) đều phải đi qua **Workspace/Note Permission Guard** và lọc quyền trên **cả `sourceNoteId` lẫn `targetNoteId`** (endpoint `public/[token]` tắt hoàn toàn Backlinks & Graph).
- **PostgreSQL Row-Level Security (RLS) an toàn với Connection Pool:** Mọi truy vấn dùng RLS **bắt buộc** bọc trong `prisma.$transaction` với lệnh `SET LOCAL app.current_user_id = ...` (tự động hủy khi kết thúc transaction để tránh rò rỉ phiên sang request khác trên pool), **đồng thời** vẫn giữ điều kiện `WHERE workspace_id = ...` trong code ứng dụng.

### 4.3. Bảo mật Kênh Đồng bộ WebSocket (`WSS /ws/sync`)
- Kiểm tra JWT và quyền truy cập `noteId` ngay lúc thiết lập kết nối WebSocket (`handleConnection`) và mỗi khi client xin join room mới.
- **Chống DoS qua WebSocket:** Giới hạn kích thước mỗi Yjs binary frame (VD: tối đa `1MB`) và rate-limit số lượng message/giây trên mỗi kết nối.

### 4.4. Bảo mật Upload Tệp đính kèm (Attachments) & Chống SSRF (PDF / Link Preview)
- **Không bao giờ tin `Content-Type` từ client:** Backend/Worker kiểm tra **Magic Bytes** thực tế của file.
- **Chống Stored XSS qua file upload:** Phục vụ ảnh/file từ một **domain tách biệt** (VD: `files.noteapp-cdn.com`) không dùng chung cookie với domain chính, kèm header `X-Content-Type-Options: nosniff` và ép `Content-Disposition: attachment` đối với các file không phải ảnh an toàn (như `.html`, `.svg`, `.js`).
- **Quét mã độc:** Worker chạy **ClamAV** quét file ngay sau khi upload lên R2/S3 trước khi cho phép người khác tải về.
- **Chống SSRF khi Export PDF & Link Preview:**
  - Worker render PDF (Puppeteer/Playwright) **chặn tuyệt đối** mọi network request ra ngoài hoặc vào dải IP Private/Metadata (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.169.254`, `::1`); chỉ cho phép load ảnh đã lưu hợp lệ trên CDN/R2 của hệ thống.
  - Tính năng Link Preview / Web Clipper phải đi qua **Outbound Proxy** có kiểm tra DNS Rebinding trước khi kết nối.

### 4.5. Bảo mật Trợ lý AI & Chống Rò rỉ Dữ liệu (AI RAG Security)
- **Cô lập dữ liệu (Tenant Isolation):** Câu truy vấn vector trên `pgvector` **bắt buộc** phải `JOIN` với bảng quyền (`workspace_members` / `note_shares`) để AI **chỉ được đọc những ghi chú mà user hiện tại có quyền xem**.
- **Chống Prompt Injection:** Nội dung ghi chú đưa vào LLM phải được bọc trong thẻ phân tách rõ ràng (VD: `<note_context>...</note_context>`) kèm chỉ thị hệ thống bỏ qua mọi lệnh thực thi nằm bên trong ghi chú.
- **Bảo vệ trước bên thứ 3 (LLM Providers):** Sử dụng gói Enterprise/API có cam kết **Zero Data Retention** (nhà cung cấp AI không lưu và không dùng ghi chú của người dùng để train model).

---

## 5. Bảo mật Hạ tầng, Chống Xâm nhập & Giám sát (SecOps)

1. **Cô lập mạng (Network Isolation):** PostgreSQL, Redis và Meilisearch nằm hoàn toàn trong **Private VPC Subnet**, không có IP Public. Chỉ API Server trong cùng VPC mới được phép kết nối qua mTLS/Internal Firewall.
2. **Quản lý Bí mật (Secrets Management):** API Keys, DB Credentials, JWT Signing Keys (dùng thuật toán bất đối xứng **EdDSA / RS256** xoay vòng định kỳ) được lưu trong **Vault / Cloud KMS**, không bao giờ lưu plain-text trong repo Git.
3. **Nhật ký Kiểm toán (Audit Logs):** Ghi nhận bất biến (append-only) các sự kiện nhạy cảm: đăng nhập thành công/thất bại, bật/tắt 2FA, thay đổi phân quyền Workspace, tạo/xóa Public Share Link, Export toàn bộ dữ liệu.
4. **Kiểm thử Bảo mật Tự động (DevSecOps trong CI/CD):**
   - **Secret Scanning (`gitleaks`):** Chặn commit nếu lỡ dính API key.
   - **Dependency Audit (`pnpm audit` / Snyk):** Cảnh báo lỗ hổng thư viện bên thứ 3.
   - **SAST & DAST:** Quét lỗ hổng mã nguồn tự động trước khi deploy lên Production.

