const prisma = require('../../utils/prisma');
const elasticsearchUtils = require('../../utils/elasticsearch');
const {
  parseHardwareIntent,
  formatVndPrice,
  enrichProductForAdvisor,
} = require('./intent.parser');
const {
  getGeminiModel,
  isGeminiConfigured,
  isGeminiCoolingDown,
  getGeminiProviderStatus,
  callGeminiGenerateContent,
} = require('./gemini.client');

function buildGreetingReply(language, user) {
  const userGreetingVi = user?.fullName ? `Xin chào **${user.fullName}**!` : 'Xin chào!';
  const userGreetingEn = user?.fullName ? `Hello **${user.fullName}**!` : 'Hello!';

  if (language === 'vi') {
    return [
      `${userGreetingVi} Mình là **AEVO Intelligence** — Chuyên gia Tư vấn Phần cứng & Trợ lý Mua sắm của AEVO Store.`,
      '',
      'Mình có thể hỗ trợ bạn ngay lập tức với các tác vụ chuyên sâu:',
      '- **Tư vấn cấu hình chuẩn xác**: Lọc theo công việc (*Lập trình, AI/ML, Đồ họa 3D/Video 8K, Gaming 240Hz, Văn phòng*) và mức ngân sách của bạn.',
      '- **So sánh thông số trực diện**: Đặt lên bàn cân 2–3 sản phẩm (CPU/GPU, RAM/SSD, màn hình, giá bán theo từng phiên bản).',
      '- **Thiết kế trọn bộ Setup (Combo Builder)**: Phối ghép đồng bộ *Laptop / Mac Studio + Màn hình Đồ họa + Bàn phím cơ & Dock Thunderbolt*.',
      '- **Mã giảm giá & Điểm thưởng Loyalty**: Tra cứu các voucher đang hoạt động và tích lũy **10% điểm thưởng** trên mọi đơn hàng.',
      '- **Tra cứu đơn hàng thời gian thực**: Nhập mã đơn (VD: `AEVO-10001`) để kiểm tra tiến trình giao nhận.',
      '',
      '> 💡 **Bắt đầu nhanh:** Hãy cho mình biết nhu cầu sử dụng hoặc ngân sách dự kiến của bạn (ví dụ: *"Laptop lập trình dưới 45 triệu"* hoặc *"So sánh MacBook Pro M5 và MacBook Air M5"*).',
    ].join('\n');
  }

  return [
    `${userGreetingEn} I am **AEVO Intelligence** — your AI Hardware Specialist & Store Concierge.`,
    '',
    'Here is how I can help you today:',
    '- **Precision Hardware Consultation**: Tailored picks for *Software Engineering, AI/ML, 3D & 8K Video Creation, High-Refresh Gaming, or Ultrabook Mobility* within your budget.',
    '- **Head-to-Head Spec Comparisons**: Side-by-side comparison tables covering variants, display tech, compute performance, and pricing.',
    '- **Complete Workspace Setup Builder**: Multi-category bundles (*Workstation + Studio Display + Mechanical Peripherals & Thunderbolt 5 Docks*).',
    '- **Live Promo Codes & Loyalty Rewards**: Check active 5-character discount codes and our **10% Loyalty Points** program.',
    '- **Real-Time Order Tracking**: Enter your order code (e.g., `AEVO-10001`) for instant fulfillment status.',
    '',
    '> 💡 **Quick Start:** Tell me your workflow or target budget (e.g., *"Laptop for coding under 35M"* or *"Compare MacBook Pro M5 vs MacBook Air M5"*).',
  ].join('\n');
}

async function buildOrderTrackingReply(language, orderCode, user) {
  if (orderCode) {
    if (!user?.id) {
      return language === 'vi'
        ? [
            `### 🔒 Xác thực tài khoản để tra cứu đơn \`${orderCode}\``,
            'Vì lý do bảo mật thông tin đơn hàng, vui lòng **[Đăng nhập](/login)** bằng tài khoản đã đặt hàng để tra cứu tiến trình xử lý và chi tiết hóa đơn.',
            '',
            '- Sau khi đăng nhập, bạn có thể nhập lại mã đơn ngay tại đây hoặc xem trong **[Lịch sử đơn hàng](/account/orders)**.',
          ].join('\n')
        : [
            `### 🔒 Sign In Required to Track \`${orderCode}\``,
            'To protect your order privacy, please **[Sign in](/login)** with the account used for this purchase before tracking order status or invoice details.',
            '',
            '- Once signed in, ask me again with your order code or open **[Order History](/account/orders)** directly.',
          ].join('\n');
    }

    let order = null;
    try {
      order = await prisma.order.findUnique({
        where: { orderNumber: orderCode },
        include: {
          items: true,
          statusHistory: {
            orderBy: { createdAt: 'desc' },
            take: 3,
          },
        },
      });
    } catch {
      order = null;
    }

    const canAccessOrder = Boolean(
      order && (order.userId === user.id || user.role === 'ADMIN')
    );

    if (!canAccessOrder) {
      return language === 'vi'
        ? [
            `### 📦 Tra cứu đơn hàng \`${orderCode}\``,
            `Mình chưa tìm thấy đơn hàng nào khớp với mã **\`${orderCode}\`** thuộc tài khoản của bạn.`,
            '',
            '- Vui lòng kiểm tra lại chính xác định dạng mã đơn (ví dụ: `AEVO-...` trong email xác nhận đơn hàng).',
            '- Bạn cũng có thể truy cập trực tiếp trang **[Lịch sử đơn hàng](/account/orders)** để tra cứu nhanh.',
          ].join('\n')
        : [
            `### 📦 Order Lookup \`${orderCode}\``,
            `I could not find an order matching **\`${orderCode}\`** associated with your account.`,
            '',
            '- Please double-check the order reference from your confirmation email.',
            '- You can also track orders directly on the **[Order History](/account/orders)** page.',
          ].join('\n');
    }

    const statusMapVi = {
      PENDING: '⏳ Đang chờ xác nhận (PENDING)',
      CONFIRMED: '✅ Đã xác nhận & giữ hàng (CONFIRMED)',
      SHIPPING: '🚚 Đang vận chuyển có bảo hiểm (SHIPPING)',
      DELIVERED: '🎉 Đã giao hàng thành công (DELIVERED)',
      CANCELLED: '❌ Đã hủy (CANCELLED)',
    };
    const statusMapEn = {
      PENDING: '⏳ Pending Confirmation (PENDING)',
      CONFIRMED: '✅ Confirmed & Reserved (CONFIRMED)',
      SHIPPING: '🚚 In Insured Transit (SHIPPING)',
      DELIVERED: '🎉 Delivered (DELIVERED)',
      CANCELLED: '❌ Cancelled (CANCELLED)',
    };

    const itemsLines = (order.items || [])
      .map(
        (it) =>
          `- **${it.quantity}× ${it.productName}** (${it.variantName}) — ${formatVndPrice(
            it.price * it.quantity
          )}`
      )
      .join('\n');

    const latestHistory = order.statusHistory?.[0];
    const latestNote = latestHistory?.note ? ` — *${latestHistory.note}*` : '';

    if (language === 'vi') {
      return [
        `### 📦 Thông tin đơn hàng \`${order.orderNumber}\``,
        `- **Trạng thái hiện tại:** ${statusMapVi[order.status] || order.status}`,
        `- **Tổng thanh toán:** **${formatVndPrice(order.totalAmount)}** (Phương thức: \`${String(order.paymentMethod || 'cod').toUpperCase()}\`)`,
        `- **Ngày đặt hàng:** ${new Date(order.createdAt).toLocaleDateString('vi-VN')}`,
        '',
        '#### Danh sách thiết bị:',
        itemsLines || '- Đang cập nhật danh sách thiết bị',
        '',
        latestHistory
          ? `> 🕒 **Cập nhật mới nhất:** ${new Date(latestHistory.createdAt).toLocaleString('vi-VN')}${latestNote}`
          : '> 💡 Bạn có thể xem chi tiết hóa đơn tại mục **Tài khoản → Lịch sử đơn hàng**.',
      ].join('\n');
    }

    return [
      `### 📦 Order Status: \`${order.orderNumber}\``,
      `- **Current Status:** ${statusMapEn[order.status] || order.status}`,
      `- **Total Amount:** **${formatVndPrice(order.totalAmount)}** (Payment: \`${String(order.paymentMethod || 'cod').toUpperCase()}\`)`,
      `- **Placed On:** ${new Date(order.createdAt).toLocaleDateString('en-US')}`,
      '',
      '#### Ordered Hardware:',
      itemsLines || '- Hardware items recorded on invoice',
      '',
      latestHistory
        ? `> 🕒 **Latest Update:** ${new Date(latestHistory.createdAt).toLocaleString('en-US')}${latestNote}`
        : '> 💡 View full invoice details anytime under **Account → Order History**.',
    ].join('\n');
  }

  if (user?.id) {
    let recentOrders = [];
    try {
      recentOrders = await prisma.order.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: 'desc' },
        take: 3,
        include: { items: true },
      });
    } catch {
      recentOrders = [];
    }

    if (recentOrders.length > 0) {
      const listVi = recentOrders
        .map(
          (o) =>
            `- **\`${o.orderNumber}\`** · Trạng thái: **${o.status}** · Tổng: **${formatVndPrice(
              o.totalAmount
            )}** (${o.items.length} sản phẩm)`
        )
        .join('\n');
      const listEn = recentOrders
        .map(
          (o) =>
            `- **\`${o.orderNumber}\`** · Status: **${o.status}** · Total: **${formatVndPrice(
              o.totalAmount
            )}** (${o.items.length} item(s))`
        )
        .join('\n');

      return language === 'vi'
        ? [
            `### 📦 Đơn hàng gần đây của ${user.fullName}`,
            listVi,
            '',
            '> 💡 Nhập trực tiếp mã đơn (VD: `' +
              recentOrders[0].orderNumber +
              '`) vào khung chat để xem chi tiết từng mốc vận chuyển, hoặc mở trang **[Lịch sử đơn hàng](/account/orders)**.',
          ].join('\n')
        : [
            `### 📦 Recent Orders for ${user.fullName}`,
            listEn,
            '',
            '> 💡 Type an order number (e.g. `' +
              recentOrders[0].orderNumber +
              '`) here to inspect full item breakdown and tracking history.',
          ].join('\n');
    }
  }

  return language === 'vi'
    ? [
        '### 📦 Tra cứu tiến trình đơn hàng AEVO',
        'Để kiểm tra trạng thái đơn hàng theo thời gian thực, bạn hãy:',
        '1. **Gửi mã đơn hàng** ngay tại khung chat này (ví dụ: `AEVO-10001`).',
        '2. Hoặc truy cập mục **[Tài khoản → Lịch sử đơn hàng](/account/orders)** để xem toàn bộ lịch sử mua sắm và điểm thưởng.',
        '',
        '> 💡 Mọi đơn hàng từ **20.000.000 ₫** đều được vận chuyển nhanh có bảo hiểm miễn phí toàn quốc.',
      ].join('\n')
    : [
        '### 📦 Real-Time Order Tracking',
        'To check your live order fulfillment status:',
        '1. **Reply with your AEVO order number** right here in the chat (e.g., `AEVO-10001`).',
        '2. Or visit **[Account → Order History](/account/orders)** to view all past orders and loyalty points.',
        '',
        '> 💡 All orders over **20,000,000 ₫** include complimentary insured express shipping.',
      ].join('\n');
}

async function buildDiscountLoyaltyReply(language, user) {
  let availableDiscounts = [];
  try {
    const discounts = await prisma.discount.findMany({
      where: { isActive: true },
      orderBy: { createdAt: 'desc' },
      take: 8,
    });
    availableDiscounts = discounts.filter((d) => d.usedCount < d.maxUses).slice(0, 5);
  } catch {
    availableDiscounts = [];
  }

  let userPoints = null;
  if (user?.id) {
    try {
      const dbUser = await prisma.user.findUnique({
        where: { id: user.id },
        select: { loyaltyPoints: true, fullName: true },
      });
      if (dbUser) userPoints = dbUser.loyaltyPoints;
    } catch {
      userPoints = null;
    }
  }

  if (language === 'vi') {
    const codeLines =
      availableDiscounts.length > 0
        ? availableDiscounts
            .map((d) => {
              const valStr =
                d.discountType === 'percentage'
                  ? `Giảm **${d.discountValue}%**`
                  : `Giảm trực tiếp **${formatVndPrice(d.discountValue)}**`;
              const remaining = Math.max(0, d.maxUses - d.usedCount);
              return `- Mã **\`${d.code}\`**: ${valStr} *(Còn ${remaining}/${d.maxUses} lượt dùng)*${
                d.description ? ` — ${d.description}` : ''
              }`;
            })
            .join('\n')
        : '- Hiện tại các mã giới hạn lượt dùng trong đợt đang tạm hết, bạn vẫn được tích và dùng **10% Loyalty Points** trực tiếp!';

    const pointsLine =
      userPoints !== null
        ? `- **Số dư điểm của bạn:** **${userPoints.toLocaleString('vi-VN')} điểm** (Tương đương **${formatVndPrice(
            userPoints * 1000
          )}** giảm trực tiếp ở bước Thanh toán).`
        : '- **Quy đổi tức thì:** `100 điểm = 100.000 ₫` trừ trực tiếp vào tổng hóa đơn ở bước Thanh toán (dùng kết hợp được cùng mã giảm giá).';

    return [
      '### 🎁 Mã Giảm Giá Đang Hoạt Động & Chương Trình Loyalty',
      '#### 1. Mã giảm giá (5 ký tự) sẵn sàng áp dụng:',
      codeLines,
      '',
      '#### 2. Đặc quyền Khách hàng Thân thiết (AEVO Loyalty 10%):',
      '- **Tích lũy tự động:** Mọi đơn hàng thành công đều được hoàn **10% giá trị thành điểm thưởng** (`1.000.000 ₫ = 100 điểm`).',
      pointsLine,
      '',
      '> 💡 **Mẹo tiết kiệm tối đa:** Ở bước **Thanh toán (Checkout)**, bạn có thể nhập mã 5 ký tự ở trên **VÀ** áp dụng điểm thưởng Loyalty cùng lúc!',
    ].join('\n');
  }

  const codeLinesEn =
    availableDiscounts.length > 0
      ? availableDiscounts
          .map((d) => {
            const valStr =
              d.discountType === 'percentage'
                ? `**${d.discountValue}% OFF**`
                : `**${formatVndPrice(d.discountValue)} OFF**`;
            const remaining = Math.max(0, d.maxUses - d.usedCount);
            return `- Code **\`${d.code}\`**: ${valStr} *(${remaining}/${d.maxUses} uses left)*${
              d.description ? ` — ${d.description}` : ''
            }`;
          })
          .join('\n')
      : '- Limited-use promo codes are currently claimed, but you automatically earn **10% in AEVO Loyalty Points** on every order!';

  const pointsLineEn =
    userPoints !== null
      ? `- **Your Available Balance:** **${userPoints.toLocaleString('en-US')} pts** (Redeemable for **${formatVndPrice(
          userPoints * 1000
        )}** off at Checkout).`
      : '- **Instant Redemption:** `100 points = 100,000 ₫` off your next purchase, stackable with promo codes at Checkout.';

  return [
    '### 🎁 Active Promo Codes & AEVO Loyalty Program',
    '#### 1. Live 5-Character Discount Codes:',
    codeLinesEn,
    '',
    '#### 2. AEVO 10% Loyalty Rewards:',
    '- **Automatic Earning:** Earn **10% back in points** on every order (`1,000,000 ₫ = 100 points`).',
    pointsLineEn,
    '',
    '> 💡 **Pro Tip:** At **Checkout**, you can stack an active 5-character discount code **AND** your Loyalty Points on the same order.',
  ].join('\n');
}

function buildPolicySupportReply(language) {
  if (language === 'vi') {
    return [
      '### 🛡️ Chính sách Bảo hành, Vận chuyển & Thanh toán tại AEVO',
      '',
      '- **Bảo hành chính hãng 24 tháng:** Toàn bộ máy trạm, MacBook, màn hình Studio và linh kiện tại AEVO đều nguyên seal chính hãng, bảo hành phần cứng **24 tháng** và hỗ trợ kỹ thuật trọn đời.',
      '- **Vận chuyển nhanh có bảo hiểm (Miễn phí từ 20 Triệu ₫):**',
      '  - **Miễn phí 100%** phí vận chuyển bảo hiểm cho mọi đơn hàng từ **20.000.000 ₫**.',
      '  - Đơn dưới 20 triệu: Giao tiêu chuẩn 2–4 ngày (`30.000 ₫`) hoặc Giao hỏa tốc ưu tiên trong ngày (`50.000 ₫`).',
      '- **4 Phương thức thanh toán linh hoạt & bảo mật:**',
      '  1. **COD (Thanh toán khi nhận hàng):** Kiểm tra ngoại quan & niêm phong phần cứng trước khi thanh toán.',
      '  2. **VietQR:** Chuyển khoản liên ngân hàng tức thời tự động điền nội dung đơn hàng.',
      '  3. **Thẻ Quốc tế (Visa / Mastercard / JCB):** Bảo mật chuẩn 3D Secure.',
      '  4. **Ví điện tử MoMo:** Quét mã QR thanh toán siêu tốc.',
      '- **Hóa đơn & Thuế:** Giá minh bạch, hỗ trợ xuất hóa đơn điện tử GTGT (10% VAT) đầy đủ.',
      '',
      '> 💡 Cần mình tư vấn dòng sản phẩm cụ thể hay kiểm tra mã giảm giá cho đơn hàng sắp tới của bạn không?',
    ].join('\n');
  }

  return [
    '### 🛡️ AEVO Official Warranty, Shipping & Payment Policies',
    '',
    '- **24-Month Official Hardware Warranty:** Every workstation, MacBook, display, and component is factory-sealed and backed by our comprehensive **24-month hardware warranty**.',
    '- **Insured Express Delivery (Free Over 20,000,000 ₫):**',
    '  - **Complimentary (Free)** insured courier shipping on all orders over **20,000,000 ₫**.',
    '  - Orders under 20M ₫: Insured Standard Courier 2–4 days (`30,000 ₫`) or Priority Same-Day/Next-Day Air (`50,000 ₫`).',
    '- **4 Secure Payment Options:**',
    '  1. **Cash on Delivery (COD):** Inspect hardware seal upon delivery.',
    '  2. **Instant Bank Transfer (VietQR):** Direct interbank transfer with order reference.',
    '  3. **Credit / Debit Card:** Visa, Mastercard, and JCB with 3D Secure verification.',
    '  4. **MoMo E-Wallet:** Instant QR wallet checkout.',
    '- **VAT & Loyalty:** Full 10% VAT invoice support plus **10% Loyalty Points** earned on every purchase.',
    '',
    '> 💡 Would you like product recommendations for your workflow or active discount codes for checkout?',
  ].join('\n');
}

function buildComparisonReply(recommendations, language) {
  const items = recommendations.slice(0, 3);
  if (items.length < 2) {
    return null;
  }

  const [a, b, c] = items;
  if (language === 'vi') {
    const colsHeader = c
      ? `| Tiêu chí | ${a.name} | ${b.name} | ${c.name} |`
      : `| Tiêu chí | ${a.name} | ${b.name} |`;
    const colsSep = c ? '| :--- | :--- | :--- | :--- |' : '| :--- | :--- | :--- |';
    const rowBrand = c
      ? `| **Thương hiệu / Danh mục** | ${a.brand} · ${a.category} | ${b.brand} · ${b.category} | ${c.brand} · ${c.category} |`
      : `| **Thương hiệu / Danh mục** | ${a.brand} · ${a.category} | ${b.brand} · ${b.category} |`;
    const rowPrice = c
      ? `| **Giá khởi điểm** | **${a.formattedPrice}** | **${b.formattedPrice}** | **${c.formattedPrice}** |`
      : `| **Giá khởi điểm** | **${a.formattedPrice}** | **${b.formattedPrice}** |`;
    const rowVariant = c
      ? `| **Cấu hình tiêu biểu** | ${a.matchedVariantName || 'Tiêu chuẩn'} | ${b.matchedVariantName || 'Tiêu chuẩn'} | ${c.matchedVariantName || 'Tiêu chuẩn'} |`
      : `| **Cấu hình tiêu biểu** | ${a.matchedVariantName || 'Tiêu chuẩn'} | ${b.matchedVariantName || 'Tiêu chuẩn'} |`;
    const rowRating = c
      ? `| **Đánh giá & Tồn kho** | ★ ${a.averageRating} (${a.variantCount} bản) | ★ ${b.averageRating} (${b.variantCount} bản) | ★ ${c.averageRating} (${c.variantCount} bản) |`
      : `| **Đánh giá & Tồn kho** | ★ ${a.averageRating} (${a.variantCount} phiên bản) | ★ ${b.averageRating} (${b.variantCount} phiên bản) |`;

    const cheaper = a.price <= b.price ? a : b;
    const premium = a.price <= b.price ? b : a;
    const priceDiff = Math.abs(premium.price - cheaper.price);

    return [
      `### ⚖️ Đặt lên bàn cân: **${a.name}** vs **${b.name}**${c ? ` vs **${c.name}**` : ''}`,
      '',
      colsHeader,
      colsSep,
      rowBrand,
      rowPrice,
      rowVariant,
      rowRating,
      '',
      '#### 🔍 Phân tích & Khuyến nghị từ Chuyên gia AEVO:',
      `- **Chọn ${premium.name} (${premium.formattedPrice}):** ${
        premium.primarySpecLine || premium.matchReason
      } Phù hợp nhất nếu bạn ưu tiên hiệu năng đỉnh cao, dư địa cấu hình dài hạn cho tác vụ nặng.`,
      `- **Chọn ${cheaper.name} (${cheaper.formattedPrice}):** ${
        cheaper.primarySpecLine || cheaper.matchReason
      } Giải pháp tối ưu chi phí${
        priceDiff > 0 ? ` (tiết kiệm **${formatVndPrice(priceDiff)}**)` : ''
      } mà vẫn đáp ứng xuất sắc nhu cầu thực tế.`,
      '',
      '> 💡 Bạn có thể nhấn **"+ Giỏ hàng"** hoặc mở từng thẻ sản phẩm bên dưới để xem chi tiết tồn kho theo từng phiên bản cấu hình.',
    ].join('\n');
  }

  const colsHeaderEn = c
    ? `| Spec / Metric | ${a.name} | ${b.name} | ${c.name} |`
    : `| Spec / Metric | ${a.name} | ${b.name} |`;
  const colsSepEn = c ? '| :--- | :--- | :--- | :--- |' : '| :--- | :--- | :--- |';
  const rowBrandEn = c
    ? `| **Brand / Category** | ${a.brand} · ${a.category} | ${b.brand} · ${b.category} | ${c.brand} · ${c.category} |`
    : `| **Brand / Category** | ${a.brand} · ${a.category} | ${b.brand} · ${b.category} |`;
  const rowPriceEn = c
    ? `| **Starting Price** | **${a.formattedPrice}** | **${b.formattedPrice}** | **${c.formattedPrice}** |`
    : `| **Starting Price** | **${a.formattedPrice}** | **${b.formattedPrice}** |`;
  const rowVariantEn = c
    ? `| **Featured Config** | ${a.matchedVariantName || 'Base Config'} | ${b.matchedVariantName || 'Base Config'} | ${c.matchedVariantName || 'Base Config'} |`
    : `| **Featured Config** | ${a.matchedVariantName || 'Base Config'} | ${b.matchedVariantName || 'Base Config'} |`;
  const rowRatingEn = c
    ? `| **Rating & Options** | ★ ${a.averageRating} (${a.variantCount} configs) | ★ ${b.averageRating} (${b.variantCount} configs) | ★ ${c.averageRating} (${c.variantCount} configs) |`
    : `| **Rating & Options** | ★ ${a.averageRating} (${a.variantCount} configs) | ★ ${b.averageRating} (${b.variantCount} configs) |`;

  const cheaper = a.price <= b.price ? a : b;
  const premium = a.price <= b.price ? b : a;
  const priceDiff = Math.abs(premium.price - cheaper.price);

  return [
    `### ⚖️ Head-to-Head Comparison: **${a.name}** vs **${b.name}**${c ? ` vs **${c.name}**` : ''}`,
    '',
    colsHeaderEn,
    colsSepEn,
    rowBrandEn,
    rowPriceEn,
    rowVariantEn,
    rowRatingEn,
    '',
    '#### 🔍 AEVO Specialist Verdict:',
    `- **Go with ${premium.name} (${premium.formattedPrice}):** ${
      premium.primarySpecLine || premium.matchReason
    } Best if you want maximum compute headroom and top-tier specifications.`,
    `- **Go with ${cheaper.name} (${cheaper.formattedPrice}):** ${
      cheaper.primarySpecLine || cheaper.matchReason
    } Ideal if you want exceptional value${
      priceDiff > 0 ? ` (saving **${formatVndPrice(priceDiff)}**)` : ''
    } with balanced everyday performance.`,
    '',
    '> 💡 Click **"+ Add"** on any product card below or open the product page to configure individual variants.',
  ].join('\n');
}

function buildSetupBundleReply(recommendations, language, targetMaxPrice) {
  const totalBundlePrice = recommendations.reduce((sum, r) => sum + (Number(r.price) || 0), 0);
  const earnedPoints = Math.floor(totalBundlePrice / 10000);

  if (language === 'vi') {
    const bulletLines = recommendations
      .map(
        (r, idx) =>
          `${idx + 1}. **[${r.category}] ${r.name}** — **${r.formattedPrice}**\n   - *Cấu hình:* \`${
            r.matchedVariantName || 'Tiêu chuẩn'
          }\` · ${r.primarySpecLine || r.matchReason}`
      )
      .join('\n');

    return [
      `### 🖥️ Đề xuất Trọn bộ Góc làm việc AEVO Studio${
        targetMaxPrice ? ` (Mục tiêu ngân sách: ${formatVndPrice(targetMaxPrice)})` : ''
      }`,
      'Dưới đây là cấu hình phối ghép đồng bộ từ các danh mục phần cứng đang sẵn hàng:',
      '',
      bulletLines,
      '',
      `- **Tổng giá trị trọn bộ:** **${formatVndPrice(totalBundlePrice)}**`,
      `- **Ưu đãi đi kèm:** Tích lũy ngay **+${earnedPoints.toLocaleString('vi-VN')} điểm Loyalty** (tương đương **${formatVndPrice(
        earnedPoints * 1000
      )}**) + **Miễn phí vận chuyển bảo hiểm toàn quốc**.`,
    ].join('\n');
  }

  const bulletLinesEn = recommendations
    .map(
      (r, idx) =>
        `${idx + 1}. **[${r.category}] ${r.name}** — **${r.formattedPrice}**\n   - *Config:* \`${
          r.matchedVariantName || 'Base'
        }\` · ${r.primarySpecLine || r.matchReason}`
    )
    .join('\n');

  return [
    `### 🖥️ AEVO Curated Workspace Setup${
      targetMaxPrice ? ` (Target Budget: ${formatVndPrice(targetMaxPrice)})` : ''
    }`,
    'Here is a synchronized multi-category hardware setup from our in-stock catalog:',
    '',
    bulletLinesEn,
    '',
    `- **Estimated Setup Total:** **${formatVndPrice(totalBundlePrice)}**`,
    `- **Included Perks:** Earn **+${earnedPoints.toLocaleString('en-US')} Loyalty Points** (worth **${formatVndPrice(
      earnedPoints * 1000
    )}**) + **Complimentary Insured Express Shipping**.`,
  ].join('\n');
}

function buildExpertConsultationReply(recommendations, intent, targetCategory, targetMaxPrice) {
  const { language, useCase, detectedBrand } = intent;

  if (!recommendations || recommendations.length === 0) {
    return language === 'vi'
      ? 'AEVO hiện có đầy đủ các dòng **MacBook M5, Laptop Workstation, Màn hình Đồ họa 4K/5K/6K, Linh kiện RTX & Ổ cứng NVMe**. Hãy cho mình biết mức ngân sách hoặc nhu cầu sử dụng cụ thể để mình lọc cấu hình chuẩn xác nhất nhé!'
      : 'I can help you configure the ideal **MacBook M5, Workstation Laptop, 4K/5K/6K Studio Monitor, RTX GPU, or NVMe SSD**. Let me know your target budget or workflow!';
  }

  const useCaseLabelVi =
    {
      programming: 'Lập trình, Kỹ thuật phần mềm & AI/ML',
      creator: 'Đồ họa 3D, Dựng phim 4K/8K & Sáng tạo nội dung',
      gaming: 'Chiến game AAA & Esports tần số quét cao',
      productivity: 'Làm việc văn phòng, Doanh nhân & Di chuyển linh hoạt',
      general: 'Hiệu năng cao & Đa nhiệm chuyên nghiệp',
    }[useCase] || 'Hiệu năng cao';

  const useCaseLabelEn =
    {
      programming: 'Software Engineering, DevOps & AI/ML',
      creator: '3D Rendering, 8K Video Editing & Studio Creation',
      gaming: 'High-Refresh AAA & Competitive Gaming',
      productivity: 'Executive Mobility & All-Day Productivity',
      general: 'High-Performance Computing',
    }[useCase] || 'Pro Computing';

  const tipByCategoryVi = {
    laptops:
      'Với nhu cầu dài hạn trong 3–5 năm tới, bạn nên ưu tiên phiên bản từ **16GB–36GB RAM Unified/DDR5** để đảm bảo đa nhiệm mượt mà khi mở nhiều ứng dụng nặng.',
    monitors:
      'Các dòng màn hình chuẩn Studio tại AEVO đều hỗ trợ kết nối **Thunderbolt / USB-C/DisplayPort** băng thông cao, giúp truyền hình ảnh 4K/5K/6K và sạc ngược cho laptop chỉ bằng 1 sợi cáp duy nhất.',
    components:
      'Mọi hệ thống máy bàn và linh kiện PC cao cấp tại AEVO đều được bảo hành chính hãng **24 tháng** kèm hỗ trợ tư vấn tương thích nguồn & tản nhiệt.',
    storage:
      'Nâng cấp ổ cứng **NVMe PCIe 4.0 / Thunderbolt** giúp rút ngắn tới 65% thời gian build project lớn, khởi động game và xuất file video RAW.',
    peripherals:
      'Kết hợp bàn phím cơ/Magic Keyboard cùng chuột công thái học giúp tăng tốc độ thao tác phím tắt và bảo vệ cổ tay khi làm việc trên 8 giờ/ngày.',
    accessories:
      'Sử dụng Dock Thunderbolt chính hãng giúp mở rộng toàn bộ cổng màn hình rời, LAN Gigabit và thẻ nhớ SDXC mà không làm suy hao băng thông.',
  };

  const tipByCategoryEn = {
    laptops:
      'For 3–5 years of headroom, we recommend prioritizing configurations with **16GB–36GB Unified/DDR5 RAM** for heavy multitasking and container workloads.',
    monitors:
      'Our studio displays feature high-bandwidth **Thunderbolt / USB-C / DisplayPort** connectivity for single-cable video + power delivery.',
    components:
      'All desktop systems and flagship PC components include our **24-month official hardware warranty** and insured express shipping.',
    storage:
      'High-speed **PCIe 4.0 NVMe & Thunderbolt SSDs** drastically cut compile times, asset loading, and 8K ProRes scrubbing.',
    peripherals:
      'Pairing precision mechanical or Force Touch peripherals reduces wrist fatigue across extended 8+ hour studio sessions.',
    accessories:
      'Thunderbolt 5 docks expand your workstation into a single-cable desktop hub supporting dual 6K displays and 240W power delivery.',
  };

  const activeCatKey = targetCategory || recommendations[0]?.categorySlug || 'laptops';

  if (language === 'vi') {
    const filterNotes = [];
    if (detectedBrand) filterNotes.push(`thương hiệu **${detectedBrand}**`);
    if (targetMaxPrice) filterNotes.push(`ngân sách **dưới ${formatVndPrice(targetMaxPrice)}**`);
    const contextPhrase = filterNotes.length > 0 ? ` (${filterNotes.join(' · ')})` : '';

    const itemBlocks = recommendations
      .slice(0, 3)
      .map((r, idx) => {
        const discountBadge =
          r.discountPercent > 0
            ? ` *(Đang giảm ${r.discountPercent}% từ ${r.formattedComparePrice})*`
            : '';
        const configLine = r.matchedVariantName
          ? `\n   - **Phiên bản đề xuất:** \`${r.matchedVariantName}\` (${r.formattedMatchedVariantPrice})`
          : '';
        const specText = r.primarySpecLine ? `\n   - **Điểm mạnh kỹ thuật:** ${r.primarySpecLine}` : '';
        return `${idx + 1}. **${r.name}** — **${r.formattedPrice}**${discountBadge}${configLine}${specText}\n   - **Phù hợp vì:** ${r.matchReason} · Đánh giá: **★ ${r.averageRating}** (${r.variantCount} tùy chọn cấu hình sẵn hàng).`;
      })
      .join('\n\n');

    return [
      `### 🎯 Tư vấn Cấu hình cho **${useCaseLabelVi}**${contextPhrase}`,
      `Dựa trên dữ liệu kho hàng thời gian thực của AEVO, mình chọn lọc **${recommendations.length} đề xuất tối ưu nhất** dành cho bạn:`,
      '',
      itemBlocks,
      '',
      `> 💡 **Lời khuyên chuyên gia:** ${
        tipByCategoryVi[activeCatKey] || tipByCategoryVi.laptops
      } Bạn có thể bấm **"So sánh 2 mẫu đầu tiên"** bên dưới nếu đang phân vân giữa các lựa chọn!`,
    ].join('\n');
  }

  const filterNotesEn = [];
  if (detectedBrand) filterNotesEn.push(`brand **${detectedBrand}**`);
  if (targetMaxPrice) filterNotesEn.push(`budget **under ${formatVndPrice(targetMaxPrice)}**`);
  const contextPhraseEn = filterNotesEn.length > 0 ? ` (${filterNotesEn.join(' · ')})` : '';

  const itemBlocksEn = recommendations
    .slice(0, 3)
    .map((r, idx) => {
      const discountBadge =
        r.discountPercent > 0
          ? ` *(Save ${r.discountPercent}% off ${r.formattedComparePrice})*`
          : '';
      const configLine = r.matchedVariantName
        ? `\n   - **Recommended Config:** \`${r.matchedVariantName}\` (${r.formattedMatchedVariantPrice})`
        : '';
      const specText = r.primarySpecLine ? `\n   - **Technical Highlight:** ${r.primarySpecLine}` : '';
      return `${idx + 1}. **${r.name}** — **${r.formattedPrice}**${discountBadge}${configLine}${specText}\n   - **Why it fits:** ${r.matchReason} · Rating: **★ ${r.averageRating}** (${r.variantCount} in-stock configurations).`;
    })
    .join('\n\n');

  return [
    `### 🎯 Curated Hardware for **${useCaseLabelEn}**${contextPhraseEn}`,
    `Based on real-time AEVO inventory and specifications, here are the **top ${recommendations.length} recommendations** for your workflow:`,
    '',
    itemBlocksEn,
    '',
    `> 💡 **Specialist Tip:** ${
      tipByCategoryEn[activeCatKey] || tipByCategoryEn.laptops
    } Click **"Compare top 2 models"** below for a side-by-side spec table!`,
  ].join('\n');
}

function buildContextualSuggestedPrompts(intent, recommendations) {
  const { language, actionType, detectedCategory } = intent;
  const hasTwoRecs = Array.isArray(recommendations) && recommendations.length >= 2;

  if (language === 'vi') {
    if (actionType === 'order_tracking') {
      return [
        'Xem mã giảm giá đang hoạt động',
        'Chính sách bảo hành & vận chuyển',
        'Laptop lập trình dưới 40 triệu',
        'Tư vấn màn hình đồ họa 4K/5K',
      ];
    }
    if (actionType === 'discount_loyalty' || actionType === 'policy_support') {
      return [
        'Laptop lập trình dưới 35 triệu',
        'So sánh MacBook Pro M5 và MacBook Air M5',
        'Màn hình 4K đồ họa tốt nhất',
        'Tư vấn combo góc làm việc 50 triệu',
      ];
    }
    if (actionType === 'comparison') {
      return [
        'Xem mã giảm giá áp dụng được',
        'Chính sách bảo hành 24 tháng & Free Ship',
        'Tư vấn thêm phụ kiện Dock & Phím chuột đi kèm',
        'Tìm phương án tương tự giá mềm hơn',
      ];
    }
    if (hasTwoRecs) {
      return [
        `So sánh ${recommendations[0].name} và ${recommendations[1].name}`,
        detectedCategory === 'laptops'
          ? 'Gợi ý màn hình rời & phụ kiện đi kèm'
          : 'Tìm lựa chọn giá mềm hơn trong danh mục này',
        'Xem mã giảm giá & ưu đãi Loyalty hiện có',
        'Chính sách bảo hành & giao hàng AEVO',
      ];
    }
    return [
      'Laptop lập trình dưới 35 triệu',
      'So sánh MacBook Pro M5 và MacBook Air M5',
      'Màn hình 4K đồ họa tốt nhất',
      'Xem mã giảm giá đang hoạt động',
    ];
  }

  if (actionType === 'order_tracking') {
    return [
      'Show active discount codes',
      'Warranty & free shipping policy',
      'Best laptop for coding under 35M VND',
      '4K OLED monitor for creators',
    ];
  }
  if (actionType === 'discount_loyalty' || actionType === 'policy_support') {
    return [
      'Best laptop for coding under 35M VND',
      'Compare MacBook Pro M5 vs MacBook Air M5',
      '4K OLED monitor for creators',
      'Build a complete workspace setup',
    ];
  }
  if (actionType === 'comparison') {
    return [
      'Show active promo codes for checkout',
      'Warranty & insured shipping details',
      'Recommend matching accessories & docks',
      'Show more affordable alternatives',
    ];
  }
  if (hasTwoRecs) {
    return [
      `Compare ${recommendations[0].name} vs ${recommendations[1].name}`,
      detectedCategory === 'laptops'
        ? 'Recommend an external monitor & dock for this'
        : 'Show more affordable options in this category',
      'Check active discount codes & loyalty perks',
      'Warranty & free shipping policy',
    ];
  }
  return [
    'Best laptop for coding under 35M VND',
    'Compare MacBook Pro M5 vs MacBook Air M5',
    '4K OLED monitor for creators',
    'Check active discount codes',
  ];
}

async function resolveCatalogProductsForIntent({
  intent,
  cleanMessage,
  lowerMsg,
  safeHistory,
  pageContext,
  targetCategory,
  targetMinPrice,
  targetMaxPrice,
}) {
  let rawProducts = [];

  // Branch B: Multi-Category Setup / Bundle Builder
  if (intent.actionType === 'setup_bundle') {
    const laptopBudget = targetMaxPrice ? Math.round(targetMaxPrice * 0.62) : undefined;
    const monitorBudget = targetMaxPrice ? Math.round(targetMaxPrice * 0.28) : undefined;
    const periphBudget = targetMaxPrice ? Math.round(targetMaxPrice * 0.12) : undefined;

    const [lapRes, monRes, perRes] = await Promise.all([
      elasticsearchUtils.searchProductsWithElasticsearch({
        category: 'laptops',
        brand: intent.detectedBrand || undefined,
        maxPrice: laptopBudget,
        inStock: 'true',
        sort: 'best-selling',
        limit: 2,
      }),
      elasticsearchUtils.searchProductsWithElasticsearch({
        category: 'monitors',
        maxPrice: monitorBudget,
        inStock: 'true',
        sort: 'best-selling',
        limit: 1,
      }),
      elasticsearchUtils.searchProductsWithElasticsearch({
        category: 'peripherals',
        maxPrice: periphBudget,
        inStock: 'true',
        sort: 'best-selling',
        limit: 1,
      }),
    ]);

    rawProducts = [
      ...(lapRes.products || []).slice(0, 1),
      ...(monRes.products || []).slice(0, 1),
      ...(perRes.products || []).slice(0, 1),
    ];
  }

  // Branch C: Head-to-Head Comparison Resolution
  if (intent.actionType === 'comparison' && rawProducts.length === 0) {
    const lastTurnWithRecs = [...safeHistory]
      .reverse()
      .find((t) => Array.isArray(t?.recommendations) && t.recommendations.length >= 2);

    if (
      lastTurnWithRecs &&
      /(2 mẫu|hai mẫu|2 máy|hai máy|2 cái|2 sản phẩm|top 2|first two|these two|cả hai|2 con)/i.test(
        lowerMsg
      )
    ) {
      const slugs = lastTurnWithRecs.recommendations.slice(0, 2).map((r) => r.slug);
      const historyResults = await Promise.all(
        slugs.map((s) => elasticsearchUtils.searchProductsWithElasticsearch({ q: s, limit: 1 }))
      );
      const matchedFromHistory = historyResults
        .map((r) => r.products?.[0])
        .filter(Boolean);
      if (matchedFromHistory.length >= 2) {
        rawProducts = matchedFromHistory;
      }
    }

    if (rawProducts.length < 2) {
      const cleanedCompare = cleanMessage
        .replace(/^(so sánh|compare|đặt lên bàn cân|khác nhau giữa|difference between)\s+/i, '')
        .trim();
      const parts = cleanedCompare
        .split(/\s+(?:và|với|vs\.?|versus|hay|and)\s+/i)
        .map((s) => s.trim())
        .filter((s) => s.length >= 2);

      if (parts.length >= 2) {
        const [resA, resB] = await Promise.all([
          elasticsearchUtils.searchProductsWithElasticsearch({ q: parts[0], inStock: 'true', limit: 2 }),
          elasticsearchUtils.searchProductsWithElasticsearch({ q: parts[1], inStock: 'true', limit: 2 }),
        ]);
        const prodA = resA.products?.[0];
        const prodB =
          resB.products?.find((p) => p.id !== prodA?.id) || resB.products?.[0];
        if (prodA && prodB && prodA.id !== prodB.id) {
          rawProducts = [prodA, prodB];
        }
      }
    }
  }

  // Branch D: Current Product Page Inquiry
  if (
    rawProducts.length === 0 &&
    pageContext?.productSlug &&
    /(sản phẩm này|máy này|chiếc này|màn hình này|cấu hình này|this product|this laptop|this monitor|this item)/i.test(
      lowerMsg
    )
  ) {
    const currentProdRes = await elasticsearchUtils.searchProductsWithElasticsearch({
      q: String(pageContext.productSlug).replace(/-/g, ' '),
      limit: 4,
    });
    if (currentProdRes.products?.length > 0) {
      rawProducts = currentProdRes.products.slice(0, 4);
    }
  }

  // Branch E: Multi-Pass Elasticsearch Hardware RAG Search
  if (rawProducts.length === 0) {
    const searchQuery = intent.keywords.join(' ');
    let esResult = await elasticsearchUtils.searchProductsWithElasticsearch({
      q: searchQuery,
      category: targetCategory || undefined,
      brand: intent.detectedBrand || undefined,
      minPrice: targetMinPrice || undefined,
      maxPrice: targetMaxPrice || undefined,
      inStock: 'true',
      limit: 6,
    });

    if (!esResult.products || esResult.products.length === 0) {
      esResult = await elasticsearchUtils.searchProductsWithElasticsearch({
        category: targetCategory || undefined,
        brand: intent.detectedBrand || undefined,
        maxPrice: targetMaxPrice || undefined,
        inStock: 'true',
        sort: 'best-selling',
        limit: 6,
      });
    }

    if (!esResult.products || esResult.products.length === 0) {
      esResult = await elasticsearchUtils.searchProductsWithElasticsearch({
        category: targetCategory || undefined,
        maxPrice: targetMaxPrice || undefined,
        inStock: 'true',
        sort: 'best-selling',
        limit: 4,
      });
    }

    if (!esResult.products || esResult.products.length === 0) {
      esResult = await elasticsearchUtils.searchProductsWithElasticsearch({
        inStock: 'true',
        sort: 'best-selling',
        limit: 4,
      });
    }

    rawProducts = esResult.products || [];
  }

  return rawProducts;
}

async function handleAiChatRequest({ body = {}, user = null }) {
  const {
    message,
    locale,
    category: explicitCategory,
    maxPrice: explicitMaxPrice,
    history: rawHistory,
    pageContext,
  } = body || {};
  const cleanMessage = String(message || '').trim();

  if (!cleanMessage) {
    return { status: 400, payload: { error: 'Message is required' } };
  }
  if (cleanMessage.length > 1000) {
    return { status: 400, payload: { error: 'Message must not exceed 1000 characters' } };
  }

  const safeHistory = Array.isArray(rawHistory) ? rawHistory.slice(-8) : [];
  const intent = parseHardwareIntent(cleanMessage, locale, safeHistory);
  const targetCategory = explicitCategory || intent.detectedCategory;
  const targetMaxPrice = explicitMaxPrice ?? intent.maxBudget;
  const targetMinPrice = intent.minBudget;
  const lowerMsg = cleanMessage.toLowerCase();

  // Branch A: Non-catalog Concierge Intents
  const conciergeIntentMap = {
    greeting_help: {
      badgeVi: 'Trợ lý AEVO Intelligence',
      badgeEn: 'AEVO Concierge',
      build: () => buildGreetingReply(intent.language, user),
    },
    order_tracking: {
      badgeVi: 'Tra cứu Đơn hàng',
      badgeEn: 'Order Tracking',
      build: () => buildOrderTrackingReply(intent.language, intent.orderCode, user),
    },
    discount_loyalty: {
      badgeVi: 'Mã giảm giá & Loyalty',
      badgeEn: 'Promos & Loyalty',
      build: () => buildDiscountLoyaltyReply(intent.language, user),
    },
    policy_support: {
      badgeVi: 'Chính sách & Bảo hành',
      badgeEn: 'Store Policies',
      build: () => buildPolicySupportReply(intent.language),
    },
  };

  if (conciergeIntentMap[intent.actionType]) {
    const handler = conciergeIntentMap[intent.actionType];
    const [reply, statusInfo] = await Promise.all([
      handler.build(),
      getGeminiProviderStatus(),
    ]);
    return {
      status: 200,
      payload: {
        reply,
        intent,
        actionBadge: intent.language === 'vi' ? handler.badgeVi : handler.badgeEn,
        recommendations: [],
        suggestedPrompts: buildContextualSuggestedPrompts(intent, []),
        engine: 'aevo-intelligence-v2',
        providerStatus: statusInfo.providerStatus,
        timestamp: new Date().toISOString(),
      },
    };
  }

  const rawProducts = await resolveCatalogProductsForIntent({
    intent,
    cleanMessage,
    lowerMsg,
    safeHistory,
    pageContext,
    targetCategory,
    targetMinPrice,
    targetMaxPrice,
  });

  const recommendations = rawProducts.slice(0, 4).map((p) =>
    enrichProductForAdvisor(p, {
      targetMaxPrice,
      useCase: intent.useCase,
      language: intent.language,
      queryLower: lowerMsg,
    })
  );

  let reply = null;
  let activeEngine = 'aevo-intelligence-v2';

  if (intent.actionType === 'comparison' && recommendations.length >= 2) {
    reply = buildComparisonReply(recommendations, intent.language);
  } else if (intent.actionType === 'setup_bundle' && recommendations.length >= 2) {
    reply = buildSetupBundleReply(recommendations, intent.language, targetMaxPrice);
  }

  if (!reply && isGeminiConfigured() && recommendations.length > 0 && !(await isGeminiCoolingDown())) {
    const catalogContext = recommendations
      .map(
        (r, i) =>
          `${i + 1}. ${r.name} (Brand: ${r.brand}, Category: ${r.category}) - Starting Price: ${
            r.formattedPrice
          } | Recommended Variant: ${r.matchedVariantName || 'Standard'} (${
            r.formattedMatchedVariantPrice
          }) | Rating: ★${r.averageRating} | Specs: ${r.primarySpecLine}`
      )
      .join('\n');

    const historyContext =
      safeHistory.length > 0
        ? safeHistory
            .slice(-4)
            .map((h) => `${h.role === 'user' ? 'Customer' : 'AEVO Advisor'}: ${h.text}`)
            .join('\n')
        : '';

    const systemInstruction =
      intent.language === 'vi'
        ? 'Bạn là AEVO Intelligence — Chuyên gia Tư vấn Phần cứng cao cấp của AEVO Store (phong cách chuyên nghiệp như Apple Specialist / Perplexity). Trả lời bằng tiếng Việt, sử dụng Markdown rõ ràng (in đậm tên sản phẩm, giá tiền, thông số kỹ thuật, gạch đầu dòng súc tích). Chỉ tư vấn dựa trên danh sách sản phẩm thật đang sẵn hàng được cung cấp.'
        : 'You are AEVO Intelligence — Senior Hardware Specialist at AEVO Store (Apple Specialist / Perplexity caliber). Respond in English using clean Markdown (bold product names, prices, specs, concise bullet points). Base your recommendations strictly on the provided in-stock catalog context.';

    const ragPrompt =
      intent.language === 'vi'
        ? `${historyContext ? `Lịch sử hội thoại:\n${historyContext}\n\n` : ''}Khách hàng hỏi: "${cleanMessage}"\n\nDữ liệu kho hàng thực tế từ Elasticsearch:\n${catalogContext}\n\nHãy phân tích nhu cầu của khách, tư vấn chi tiết các sản phẩm trên (nêu rõ cấu hình đề xuất, giá bán, điểm mạnh kỹ thuật) và đưa ra 1 lời khuyên chọn mua chuyên sâu.`
        : `${historyContext ? `Conversation History:\n${historyContext}\n\n` : ''}Customer asked: "${cleanMessage}"\n\nLive Elasticsearch Catalog Data:\n${catalogContext}\n\nProvide an expert, structured consultation highlighting the best matching configurations, prices, technical strengths, and a concise buying tip.`;

    const geminiReply = await callGeminiGenerateContent([{ text: ragPrompt }], {
      systemInstruction,
      maxOutputTokens: 750,
    });
    if (geminiReply) {
      reply = geminiReply;
      activeEngine = `gemini-rag (${getGeminiModel()})`;
    }
  }

  if (!reply) {
    reply = buildExpertConsultationReply(
      recommendations,
      intent,
      targetCategory,
      targetMaxPrice
    );
  }

  const actionBadgeMapVi = {
    comparison: 'So sánh Thông số',
    setup_bundle: 'Thiết kế Góc làm việc',
    product_recommendation: 'Tư vấn Cấu hình Chuyên sâu',
  };
  const actionBadgeMapEn = {
    comparison: 'Spec Comparison',
    setup_bundle: 'Workspace Builder',
    product_recommendation: 'Hardware Consultation',
  };

  const statusInfo = await getGeminiProviderStatus();
  const suggestedPrompts = buildContextualSuggestedPrompts(intent, recommendations);

  return {
    status: 200,
    payload: {
      reply,
      intent,
      actionBadge:
        intent.language === 'vi'
          ? actionBadgeMapVi[intent.actionType] || 'Tư vấn Cấu hình'
          : actionBadgeMapEn[intent.actionType] || 'Hardware Advisor',
      recommendations,
      suggestedPrompts,
      engine: activeEngine,
      providerStatus: statusInfo.providerStatus,
      timestamp: new Date().toISOString(),
    },
  };
}

module.exports = {
  buildGreetingReply,
  buildOrderTrackingReply,
  buildDiscountLoyaltyReply,
  buildPolicySupportReply,
  buildComparisonReply,
  buildSetupBundleReply,
  buildExpertConsultationReply,
  buildContextualSuggestedPrompts,
  handleAiChatRequest,
};
