# Hướng dẫn Đưa NoteFlow lên Internet Miễn phí 100% (Phương án A)

Kiến trúc miễn phí **0 đồng/tháng — không cần thẻ ngân hàng**, chạy liên tục để bất kỳ ai có link cũng có thể vào đăng ký & sử dụng:

- **Database PostgreSQL + `pgvector`:** [Neon.tech](https://neon.tech) (Free 500 MB)
- **Backend API + WebSocket:** [Render.com](https://render.com) (Free Tier — Singapore, dùng sẵn `render.yaml`)
- **Frontend Web (Next.js):** [Vercel](https://vercel.com) (Hobby Free — tặng sẵn domain `*.vercel.app` + HTTPS + tự proxy `/api/v1` cùng domain để bảo toàn Cookie `HttpOnly; SameSite=Strict`)
- **Ảnh đính kèm:** Tự động lưu sao lưu trong PostgreSQL (<= 5 MB/ảnh) nên **không bị mất ảnh** khi Render Free khởi động lại.

---

## Bước 1: Đẩy mã nguồn lên GitHub

1. Tạo một repository mới trên [GitHub](https://github.com/new) (đặt Private hay Public đều được), ví dụ `noteflow`.
2. Mở terminal tại thư mục dự án và chạy:

```bash
git init
git add .
git commit -m "Ready for free production deployment"
git branch -M main
git remote add origin https://github.com/<TEN_GITHUB_CUA_BAN>/noteflow.git
git push -u origin main
```

---

## Bước 2: Tạo Database miễn phí trên Neon.tech (2 phút)

1. Đăng nhập [Neon.tech](https://neon.tech) bằng tài khoản GitHub.
2. Bấm **Create Project** → đặt tên `noteflow` → chọn vùng gần Việt Nam nhất (**AWS Asia Pacific Singapore — `ap-southeast-1`**).
3. Copy chuỗi **Connection String** (dạng `postgresql://neondb_owner:...@ep-xxx.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`).
   - *Lưu ý:* Extension `pgvector` và toàn bộ bảng dữ liệu sẽ được script `apps/api/scripts/prod-init-db.mjs` tự động khởi tạo ở Bước 3, bạn không cần chạy SQL thủ công!

---

## Bước 3: Deploy Backend API + WebSocket lên Render (3 phút)

1. Đăng nhập [Render.com](https://render.com) bằng GitHub.
2. Bấm **New +** → chọn **Blueprint** → chọn repo `noteflow` (Render sẽ tự đọc file `render.yaml` có sẵn trong dự án).
3. Render đã tự sinh sẵn các khóa bí mật (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `UPLOAD_SIGNING_SECRET`, `APP_ENCRYPTION_KEY`). Bạn chỉ cần điền:
   - `DATABASE_URL`: Dán chuỗi PostgreSQL từ Bước 2 (Neon).
   - `WEB_ORIGIN`: Tạm điền `https://noteflow.vercel.app` (sẽ cập nhật lại đúng link thật sau Bước 4).
   - `PUBLIC_API_URL`: Tạm để trống hoặc điền link Render sau khi tạo xong (vd `https://noteflow-api.onrender.com`).
   - `GEMINI_API_KEY` *(tùy chọn)*: Dán API Key từ [Google AI Studio](https://aistudio.google.com/apikey) nếu muốn bật Trợ lý AI Gemini thật (nếu bỏ trống hệ thống vẫn chạy tốt bằng chế độ local fallback).
   - `REDIS_URL` *(tùy chọn)*: Để trống (hệ thống tự dùng in-memory store).
4. Bấm **Apply** và chờ ~3 phút cho đến khi trạng thái chuyển sang **Live**.
5. Copy URL của backend vừa tạo, ví dụ: `https://noteflow-api.onrender.com`. Kiểm tra nhanh bằng cách mở `https://noteflow-api.onrender.com/api/v1/health` — thấy `"status":"ok"` là thành công!

---

## Bước 4: Deploy Frontend Web lên Vercel (2 phút)

1. Đăng nhập [Vercel.com](https://vercel.com) bằng GitHub → bấm **Add New... → Project** → chọn repo `noteflow`.
2. Ở mục **Root Directory**, bấm **Edit** và chọn **`apps/web`** *(rất quan trọng cho monorepo)*.
3. Mở mục **Environment Variables** và thêm đúng 4 biến sau:

| Key | Value (thay bằng URL thật của bạn) |
| :--- | :--- |
| `API_PROXY_TARGET` | `https://noteflow-api.onrender.com` *(không có dấu `/` ở cuối)* |
| `NEXT_PUBLIC_API_URL` | `/api/v1` *(dùng proxy cùng domain để Cookie `SameSite=Strict` hoạt động hoàn hảo)* |
| `NEXT_PUBLIC_WS_URL` | `wss://noteflow-api.onrender.com/ws/sync` |
| `NEXT_PUBLIC_SITE_URL` | `https://<ten-du-an-cua-ban>.vercel.app` |

4. Bấm **Deploy** và chờ ~2 phút.
5. Nhận link web chính thức của bạn (ví dụ `https://noteflow-huy.vercel.app`)!

---

## Bước 5: Nối 2 đầu & Kiểm tra hoàn chỉnh (1 phút)

1. Quay lại **Render Dashboard** → dịch vụ `noteflow-api` → mục **Environment**:
   - Sửa `WEB_ORIGIN` thành đúng link Vercel của bạn (ví dụ `https://noteflow-huy.vercel.app`).
   - Sửa `PUBLIC_API_URL` thành đúng link Vercel của bạn (`https://noteflow-huy.vercel.app`) để các liên kết tải ảnh/tệp đi qua cùng domain HTTPS.
   - Bấm **Save Changes** để Render tự khởi động lại.
2. Mở link `https://noteflow-huy.vercel.app` trên điện thoại hoặc máy tính khác:
   - Thử bấm **Đăng nhập nhanh Tài khoản Demo** hoặc đăng ký tài khoản mới.
   - Thử tạo ghi chú, vẽ Graph View, upload ảnh và chia sẻ link công khai!

---

## Mẹo nâng cao (Tùy chọn)

- **Gắn tên miền riêng miễn phí `.id.vn` (nếu 18–23 tuổi):** Vào Vercel → **Settings → Domains** thêm tên miền của bạn, rồi cập nhật `WEB_ORIGIN` trên Render thành `https://noteflow-huy.vercel.app,https://tenban.id.vn` (hỗ trợ nhiều domain ngăn cách bằng dấu phẩy).
- **Giảm thời gian ngủ đông của Render Free:** Dùng dịch vụ ping miễn phí như [UptimeRobot](https://uptimerobot.com) hoặc [cron-job.org](https://cron-job.org) gọi `GET https://noteflow-api.onrender.com/api/v1/health` mỗi 10–14 phút trong khung giờ bạn hay sử dụng.
- **Đưa lên Google Tìm kiếm:** Vào [Google Search Console](https://search.google.com/search-console), thêm link Vercel của bạn và gửi sitemap `https://<link-cua-ban>/sitemap.xml` (đã tạo sẵn `robots.ts` và `sitemap.ts`).
