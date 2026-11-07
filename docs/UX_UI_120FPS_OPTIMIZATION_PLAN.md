# Kế Hoạch Tối Ưu Toàn Diện UX/UI Đạt Chuẩn 120fps (Frame Budget ≤ 8.33ms)

> **Mục tiêu:** Đưa toàn bộ trải nghiệm tương tác, cuộn trang, chuyển cảnh, lọc sản phẩm, giỏ hàng, chọn địa chỉ hành chính Việt Nam (3.321 đơn vị) và trợ lý AI streaming của hệ thống **AEVO** đạt độ mượt **120fps** (ngân sách mỗi khung hình **≤ 8.33ms**, 0 layout shift `CLS = 0`, 0 forced synchronous reflow, phản hồi thao tác tức thì), đồng thời bảo toàn **100%** nghiệp vụ theo `docs/requirement.md` và toàn bộ các bộ kiểm thử E2E hiện có.

---

## 1. Nguyên Tắc Kỹ Thuật & Ràng Buộc Bảo Toàn Hệ Thống

1. **Ngân sách khung hình 120Hz (8.33ms Budget):**
   - Ở tần số quét 120Hz, trình duyệt chỉ có **8.33ms** cho toàn bộ chu trình `Input -> JS -> Style -> Layout -> Paint -> Composite`.
   - Mọi hiệu ứng chuyển động liên tục chỉ được phép nội suy các thuộc tính chạy trên **GPU Compositor Thread** (`transform`, `opacity`) hoặc thuộc tính màu không gây reflow (`color`, `background-color`, `border-color`). Tuyệt đối không nội suy `all`, `box-shadow`, `width`, `height`, `top`, `left`, `margin`, `padding`.
2. **Bảo toàn tuyệt đối đặc tả & E2E Contracts:**
   - Giữ nguyên cấu trúc Admin theo `docs/requirement.md` (không thêm tính năng thừa ngoài đặc tả).
   - Giữ nguyên toàn bộ `data-testid`, cấu trúc `<title>` (`formatAevoTitle`), hệ thống token màu Sáng/Tối (`--aevo-*`), đa ngôn ngữ `ENG/VIE`, tên các `@keyframes` trong `tailwind.config.js`, trạng thái kết thúc `transform: 'none'` (không phá vỡ `position: fixed`), và quy tắc trợ năng `@media (prefers-reduced-motion: reduce)`.

---

## 2. Chẩn Đoán Các Điểm Nghẽn Hiện Tại

| Nhóm Điểm Nghẽn | Vị Trí Phát Hiện | Tác Động Lên Khung Hình 120Hz |
| :--- | :--- | :--- |
| **1. Lạm dụng `transition-all` & nội suy `box-shadow`** | `globals.css` (`.btn-*`, `.card-interactive`, `.hover-lift`, `.surface-card`, `.input-field`) và **75 vị trí** trên 25+ file component/page | Buộc trình duyệt tính toán lại layout & vẽ lại bóng đổ (`Invalidates Paint`) liên tục trên từng khung hình 8.33ms khi hover, đổi kích thước cửa sổ hoặc chuyển Dark Mode. |
| **2. Animation trên thuộc tính Layout (`width`, `backgroundPosition`)** | Thanh phân bố đánh giá sao trong `ProductDetailClient.js`, thanh tỷ trọng danh mục trong `admin/page.js`, keyframe `shimmer` trong `tailwind.config.js` | Kích hoạt **Layout Reflow + Main-thread Paint** mỗi khung hình thay vì chạy trên GPU Compositor. |
| **3. Chuẩn hóa Unicode NFD lặp lại trên 3.321 xã/phường & Layout Thrashing** | `VnAddressSelector.js` + `vn-admin-units.json` (784KB) | Gọi `.normalize('NFD').replace(...)` lặp lại trên hàng nghìn phần tử mỗi lần gõ phím; vòng lặp `while` đọc `getComputedStyle` xen kẽ ghi `el.style.zIndex` gây **Forced Synchronous Layout**. |
| **4. Streaming AI bằng `setInterval(..., 24)` lệch nhịp VSync** | `AiAssistantWidget.js` | Chu kỳ 24ms (~41.6fps) lệch pha với nhịp quét 8.33ms của màn hình 120Hz gây hiện tượng khựng nhịp (micro-judder), đồng thời parse lại Markdown của toàn bộ lịch sử chat ở mỗi tick và gán `scrollTop = scrollHeight` đồng bộ giữa frame. |
| **5. Re-render dây chuyền & độ trễ mạng khi thao tác** | `CatalogClient.js`, `HomeClient.js`, `ProductCard.js`, `Pagination.js`, `CartClient.js`, `admin/page.js` | Gõ ô tìm kiếm/giá làm re-render toàn bộ lưới `ProductCard`; bấm `+/-` giỏ hàng phải chờ mạng mới đổi số lượng; biểu đồ Recharts chạy vòng lặp JS SVG animation 1.500ms khi đổi kỳ báo cáo. |

---

## 3. Lộ Trình Triển Khai 6 Bước (Mỗi Bước Kiểm Thử & Commit Độc Lập)

### Bước 1: Nền Tảng CSS Compositor 120fps (`globals.css` & `tailwind.config.js`)
- **Files:** `apps/web/app/globals.css`, `apps/web/tailwind.config.js`, `apps/api/test/fps-120.e2e.js`
- **Thay đổi chính:**
  - Tạo lớp tiện ích `.transition-gpu` chỉ định tường minh `transition-property: transform, opacity, color, background-color, border-color` với đường cong gia tốc mượt `cubic-bezier(0.22, 1, 0.36, 1)`.
  - Thay thế toàn bộ `transition-all` trong `@layer components` (`.btn-primary`, `.btn-secondary`, `.btn-ghost`, `.btn-interactive`, `.input-field`, `.surface-card`, `.card-interactive`, `.hover-lift`, `.surface-muted-panel`) bằng transition tường minh trên GPU (giữ nguyên `hover:shadow-*` để áp dụng tức thì không nội suy đa khung hình).
  - Bổ sung `.section-contain` (`contain: layout style`) giúp cô lập phạm vi tính toán layout của từng phân khu lớn mà không ảnh hưởng bounding box của phần tử con.
  - Bổ sung `touch-action: manipulation` và `-webkit-tap-highlight-color: transparent` cho các phần tử tương tác (`a, button, input, select, textarea, [role="button"]`) để loại bỏ độ trễ chạm trên màn hình cảm ứng 120Hz, cùng `overscroll-behavior: contain` cho ngăn kéo/hộp thoại.
  - Tối ưu keyframe `shimmer` sang `transform: translate3d(...)` / compositor-safe.
- **Kiểm thử & Commit:** Viết test kiểm tra cấu hình CSS compositor trong `apps/api/test/fps-120.e2e.js`, xác nhận `ANIM-01..03` & `DM-01..03` xanh, sau đó commit Bước 1.

### Bước 2: Chuẩn Hóa Compositor-Only Transitions, Sticky Layer & Preload Ảnh Kề Toàn Hệ Thống
- **Files:** Các component trong `apps/web/components/**` và các trang trong `apps/web/app/**`
- **Thay đổi chính:**
  - Quét sạch toàn bộ ~65 vị trí dùng `transition-all` còn lại trên `SiteHeader`, `SettingsMenu`, `ThemeSwitcher`, `LanguageSwitcher`, `HomeClient`, `ProductCard`, `Pagination`, `CatalogClient`, `ProductDetailClient`, `CartClient`, `CheckoutClient`, `AdminShell` và các trang Auth/Account/Admin, chuyển sang `transition-gpu` / `transition-colors` / `transition-transform`.
  - Đổi thanh phân bố đánh giá sao trong `ProductDetailClient.js` và thanh tỷ trọng trong `app/admin/page.js` từ nội suy `width` sang `transform: scaleX(...)` với `origin-left` (0 layout reflow, 0 repaint).
  - Thêm `transform-gpu` cho thanh điều hướng cố định có `backdrop-blur-md` (`SiteHeader`, `AdminShell`) để tách lớp kết hợp trên GPU khi cuộn nhanh 120Hz.
  - Bổ sung cơ chế **Preload ảnh kề trong thời gian rảnh (`requestIdleCallback` / `Image`)** tại `ProductDetailClient.js` giúp chuyển ảnh Gallery / vuốt cảm ứng mượt tức thì không chớp trắng giải mã ảnh.
  - Áp dụng `.section-contain` cho các phân khu dưới màn hình đầu trên Trang chủ và Trang chi tiết sản phẩm.
- **Kiểm thử & Commit:** Mở rộng `fps-120.e2e.js` kiểm tra 0 `transition-all` trên toàn bộ mã nguồn `apps/web` và kiểm tra computed style thực tế trên trình duyệt, sau đó commit Bước 2.

### Bước 3: Tối Ưu Luồng Render React 18, Optimistic Cart UI & Bundle/Chart Tuning
- **Files:** `ProductCard.js`, `Pagination.js`, `CatalogClient.js`, `HomeClient.js`, `CartClient.js`, `app/layout.js`, `app/admin/page.js`, `next.config.js`
- **Thay đổi chính:**
  - Bọc `React.memo` cho `ProductCard` và `Pagination` để ngăn re-render thừa khi người dùng gõ phím hoặc tương tác thanh công cụ.
  - Sử dụng React 18 `startTransition` trong `CatalogClient.js` (cập nhật URL bộ lọc, chuyển đổi chế độ xem Grid/List) và phân trang `HomeClient.js` để luồng sự kiện đầu vào luôn ưu tiên tuyệt đối dưới 8.33ms.
  - Nâng cấp `CartClient.js` với **Optimistic UI**: cập nhật ngay lập tức số lượng, thành tiền, thuế, phí vận chuyển và huy hiệu giỏ hàng trên Header ngay tại frame bấm nút `+/-`/xóa (0ms độ trễ cảm nhận), đồng bộ ngầm với API và tự động hoàn tác (rollback) nếu server báo lỗi.
  - Cấu hình `experimental: { optimizePackageImports: ['lucide-react', 'recharts'] }` trong `next.config.js` (bỏ `transpilePackages: ['lucide-react']` cũ), đặt `{ ssr: false }` cho `AiAssistantWidget` trong `app/layout.js`, và thêm `debounce={50}` + `isAnimationActive={false}` cho các biểu đồ Recharts trong `app/admin/page.js`.
- **Kiểm thử & Commit:** Kiểm thử độ trễ Optimistic Cart, kiểm tra build Next.js và các bài test hiệu năng SSR/CSR, sau đó commit Bước 3.

### Bước 4: Chỉ Mục O(1) Cho 3.321 Đơn Vị Hành Chính Việt Nam & Xóa Bỏ Layout Thrashing (`VnAddressSelector`)
- **Files:** `apps/web/lib/vn-admin-index.js` (mới), `apps/web/components/address/VnAddressSelector.js`
- **Thay đổi chính:**
  - Xây dựng module chỉ mục khởi tạo lười (`lib/vn-admin-index.js`) tiền xử lý một lần duy nhất chuỗi tìm kiếm không dấu (`_search`), bảng băm `Map` tra cứu O(1) theo mã/tên tỉnh/phường và bộ đếm phân loại (`Phường`, `Xã`, `Đặc khu`).
  - Loại bỏ hoàn toàn việc gọi `.normalize('NFD')` lặp lại trên hàng nghìn phần tử khi render hoặc gõ tìm kiếm (giảm thời gian lọc mỗi phím gõ xuống **< 0.2ms**).
  - Sửa vòng lặp nâng `z-index` tổ tiên trong `VnAddressSelector.js`: tách hoàn toàn **pha Đọc (`getComputedStyle`)** trước và **pha Ghi (`el.style`)** sau để triệt tiêu 100% Forced Synchronous Layout khi mở menu Tỉnh/Phường, kèm `overscroll-contain` cho danh sách cuộn.
- **Kiểm thử & Commit:** Đo thời gian thực thi tra cứu & gõ tìm kiếm địa chỉ (< 2ms) bằng test tự động, kiểm tra tính chính xác 2 cấp hành chính, sau đó commit Bước 4.

### Bước 5: Engine Streaming `requestAnimationFrame` 120Hz & Memo Hóa Tin Nhắn AI (`AiAssistantWidget`)
- **Files:** `apps/web/components/ai/AiAssistantWidget.js`
- **Thay đổi chính:**
  - Thay thế bộ đếm `setInterval(..., 24)` bằng vòng lặp **`requestAnimationFrame` đồng bộ trực tiếp với xung nhịp VSync 120Hz**, tính toán lượng từ xuất ra mượt theo delta thời gian thực `performance.now()`.
  - Đưa thao tác ghim cuộn `feedRef.current.scrollTop = feedRef.current.scrollHeight` vào đúng pha frame mà không gây ép buộc tính toán lại bố cục giữa chừng, bổ sung `overscroll-contain`.
  - Tách và bọc `React.memo` cho component bong bóng tin nhắn (`ChatMessageBubble`) để các tin nhắn cũ cùng thẻ sản phẩm gợi ý không bao giờ bị parse/diff lại khi tin nhắn mới đang stream ở 120fps.
- **Kiểm thử & Commit:** Kiểm thử tốc độ khung hình khi AI stream, nút Skip ("Hiện hết") và cơ chế tự mở khóa cuộn khi người dùng lăn chuột lên, sau đó commit Bước 5.

### Bước 6: Kiểm Thử Chuyên Sâu 120fps (`fps-120.e2e.js`) & Tổng Duyệt Toàn Hệ Thống Trước Bàn Giao
- **Files:** `apps/api/test/fps-120.e2e.js`, `package.json`, `docs/UX_UI_120FPS_OPTIMIZATION_PLAN.md`
- **Thay đổi chính:**
  - Hoàn thiện bộ kiểm thử tự động `apps/api/test/fps-120.e2e.js` (gắn lệnh `npm run test:120fps`) đo đạc trực tiếp trên Chromium thật:
    - Kiểm toán mã nguồn & computed CSS: 0 `transition-all`, 0 layout/paint-thrashing transitions.
    - Đo frame delta thực tế bằng `requestAnimationFrame` + `PerformanceObserver` (`longtask`, `layout-shift`) khi cuộn mượt liên tục trên Trang chủ, Danh mục, Chi tiết sản phẩm, lọc sản phẩm, mở chọn 34 tỉnh / 3.321 xã phường, cập nhật giỏ hàng Optimistic, stream AI và chuyển đổi giao diện Sáng/Tối + Ngôn ngữ Việt/Anh (`CLS = 0`).
  - Build bản Production chuẩn (`npm run build --workspace=apps/web`) và thực thi toàn bộ các bộ E2E của dự án:
    1. `npm run test:120fps` (Bộ kiểm thử 120fps mới)
    2. `node apps/api/test/animations.e2e.js` (25 bài test ANIM-01..25)
    3. `npm run test:ux-ui` (40 bài test UX-01..40)
    4. `npm run test:perf-seo` (10 bài test SEO-01..06 & PERF-01..04)
    5. `node apps/api/test/darkmode.e2e.js` (20 bài test DM-01..20)
    6. `node apps/api/test/i18n.e2e.js` (Đa ngôn ngữ ENG/VIE)
    7. `npm run test:phase6` (Tích hợp AI & luồng nâng cao)
  - Cập nhật số liệu đo đạc thực tế vào tài liệu và tạo commit cuối cùng trước khi bàn giao.

---

## 4. Kết Quả Đo Kiểm Thực Tế Trên Bản Production (`next build` + `next start`)

### 4.1. Số Liệu Khung Hình & Tương Tác (`FPS-01 .. FPS-18`)
- **Kiểm toán Compositor CSS (`FPS-01..06`):** `0` lần xuất hiện `transition-all` trên toàn bộ **63 file nguồn** `apps/web`; mọi nút bấm, thẻ sản phẩm, ngăn kéo, thanh phân bố sao PDP và thanh tỷ trọng Admin đều nội suy bằng `transform` (`scaleX`, `translate3d`) / `opacity` / màu nền, kèm `touch-action: manipulation` và `transform-gpu` trên các thanh điều hướng cố định.
- **Tương tác Danh mục & Phân trang (`FPS-07, FPS-15`):** Thời gian thực thi đồng bộ khi chuyển chế độ xem `Grid <-> List` trung bình **0.3ms** (nhanh hơn **27 lần** so với ngân sách 8.33ms của màn hình 120Hz), `CLS = 0`, `0` long task (`> 50ms`).
- **Giỏ hàng Optimistic UI (`FPS-09`):** Cập nhật số lượng, tổng tiền và huy hiệu Header trong **49ms** ngay cả khi mạng API bị trễ giả lập `450ms`, đồng thời tự động hoàn tác chính xác khi API trả lỗi `400`.
- **Chỉ mục 3.321 Đơn vị Hành chính Việt Nam (`FPS-10..11`):** Tiền chuẩn hóa NFD một lần duy nhất cho **34 tỉnh/thành & 3.321 xã/phường** — thực hiện 100 lượt tìm kiếm toàn quốc hết **19.73ms (~0.197ms/phím)**; lọc trực tiếp trên giao diện `/checkout` chỉ mất **4ms**, tách bạch hoàn toàn pha Đọc/Ghi DOM (0 forced synchronous reflow).
- **Engine AI Streaming VSync (`FPS-12..13`):** Đồng bộ `requestAnimationFrame` + `React.memo(ChatMessageBubble)` ghi nhận **0 khung hình nghẽn (`> 50ms`)** xuyên suốt quá trình stream trực tiếp và hiển thị thẻ gợi ý sản phẩm.
- **Cuộn Trang chủ, PDP, Đổi Sáng/Tối & Đa Ngôn ngữ, Admin Recharts (`FPS-14, 16, 17, 18`):** Toàn bộ đạt **`CLS = 0`**, **`0` long task (`> 50ms`)**, **`0` lỗi/cảnh báo Console**. Dung lượng First Load JS dùng chung của bản build production chỉ **87.5 kB** (chunk trang chủ `/`: **4.59 kB**, `/products`: **8.37 kB**, `/cart`: **5.27 kB**).

### 4.2. Tổng Hợp 7 Bộ Kiểm Thử E2E Toàn Hệ Thống (155/155 PASS)

| Bộ Kiểm Thử | Lệnh Thực Thi | Kết Quả |
| :--- | :--- | :---: |
| **120fps Compositor & Frame-Budget** | `npm run test:120fps` | **18 / 18 PASS** |
| **UI Animations & Micro-Interactions** | `node apps/api/test/animations.e2e.js` | **25 / 25 PASS** |
| **UX/UI + Chrome DevTools Gate** | `npm run test:ux-ui` | **40 / 40 PASS** |
| **Performance, SSR Hydration & SEO** | `npm run test:perf-seo` | **10 / 10 PASS** |
| **Dark Mode Semantic Tokens** | `node apps/api/test/darkmode.e2e.js` | **20 / 20 PASS** |
| **Internationalization (ENG / VIE)** | `node apps/api/test/i18n.e2e.js` | **22 / 22 PASS** |
| **Phase 6 (CI/CD, Microservices, AI, ES)** | `npm run test:phase6` | **20 / 20 PASS** |
| **TỔNG CỘNG** | **7 Suites trên Production Build** | **155 / 155 PASS (0 FAIL)** |
