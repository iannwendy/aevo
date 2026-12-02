const CATEGORY_HINTS = [
  {
    slug: 'laptops',
    labelEn: 'Laptops & Ultrabooks',
    labelVi: 'Laptop & Máy tính xách tay',
    keywords: [
      'laptop', 'macbook', 'ultrabook', 'notebook', 'thinkpad', 'zenbook', 'xps', 'rog zephyrus', 'zephyrus', 'spectre', 'probook', 'surface',
      'máy tính xách tay', 'máy tính', 'laptop gaming', 'laptop văn phòng', 'laptop đồ họa', 'laptop lập trình', 'macbook pro', 'macbook air', 'macbook neo',
    ],
    visualLabels: ['Clamshell Laptop Chassis', '16:10 Retina/OLED Display', 'Backlit Keyboard Deck'],
  },
  {
    slug: 'monitors',
    labelEn: 'Studio & Gaming Monitors',
    labelVi: 'Màn hình máy tính',
    keywords: [
      'monitor', 'display', 'screen', 'ultrawide', 'oled', '4k', '5k', '6k', '144hz', '240hz', 'ips', 'odyssey', 'ultrasharp', 'proart', 'studio display', 'pro display',
      'màn hình', 'màn hình rời', 'màn hình đồ họa', 'màn hình gaming', 'màn hình 4k', 'màn hình 5k',
    ],
    visualLabels: ['Ultra-Thin Bezel Display', 'Ergonomic Monitor Stand', 'Wide Color Gamut Panel'],
  },
  {
    slug: 'components',
    labelEn: 'PC Components & Desktops (GPU, CPU, RAM, Mac Studio)',
    labelVi: 'Linh kiện PC & Máy bàn (Card đồ họa, CPU, RAM, Mac Studio)',
    keywords: [
      'gpu', 'rtx', 'radeon', 'graphics card', 'video card', 'cpu', 'processor', 'ryzen', 'intel', 'core i7', 'core i9', 'ultra 9',
      'motherboard', 'mainboard', 'ram', 'ddr5', 'memory', 'psu', 'power supply', 'cooler', 'noctua', 'fan', 'aio', 'component',
      'mac studio', 'mac mini', 'imac', 'mac pro', 'desktop', 'máy bàn',
      'linh kiện', 'card màn hình', 'card đồ họa', 'vi xử lý', 'bo mạch chủ', 'tản nhiệt', 'nguồn máy tính', 'nâng cấp pc',
    ],
    visualLabels: ['PCIe Hardware Component', 'Heatsink & Thermal Fins', 'Anodized PCB Shroud'],
  },
  {
    slug: 'storage',
    labelEn: 'NVMe SSDs & High-Speed Storage',
    labelVi: 'Ổ cứng SSD NVMe & Lưu trữ',
    keywords: [
      'ssd', 'nvme', 'm.2', 'pcie 4.0', 'pcie 5.0', 'hard drive', 'hdd', 'storage', 'portable ssd', '990 pro', 'wd black', 'crucial', 'seagate', 'sandisk',
      'ổ cứng', 'lưu trữ', 'ổ cứng di động', 'nâng cấp ssd', 'dung lượng',
    ],
    visualLabels: ['M.2 NVMe Form Factor', 'Aluminum Thermal Spreader', 'High-Speed Flash Storage'],
  },
  {
    slug: 'peripherals',
    labelEn: 'Keyboards, Mice & Audio Peripherals',
    labelVi: 'Bàn phím cơ, Chuột & Phụ kiện ngoại vi',
    keywords: [
      'keyboard', 'mechanical', 'keychron', 'magic keyboard', 'mouse', 'mice', 'magic mouse', 'magic trackpad', 'trackpad',
      'logitech', 'mx master', 'superlight', 'headset', 'microphone', 'webcam', 'stream deck', 'razer', 'hyperx',
      'bàn phím', 'bàn phím cơ', 'chuột', 'chuột không dây', 'chuột gaming', 'tai nghe', 'ngoại vi', 'bàn di',
    ],
    visualLabels: ['Mechanical Keycap Profile', 'Ergonomic Desktop Peripheral', 'CNC Wireless Housing'],
  },
  {
    slug: 'accessories',
    labelEn: 'Thunderbolt Docks, Hubs & Desk Stands',
    labelVi: 'Dock Thunderbolt, Hub USB-C & Giá đỡ',
    keywords: [
      'dock', 'docking', 'thunderbolt', 'hub', 'usb-c', 'magsafe', 'adapter', 'cable', 'displayport', 'hdmi', 'stand', 'riser', 'mount', 'caldigit', 'anker', 'lamicall', 'twelvesouth',
      'bộ chuyển đổi', 'giá đỡ', 'cáp', 'kết nối', 'phụ kiện', 'chân đế',
    ],
    visualLabels: ['Anodized Aluminum Hub/Dock', 'Multi-Port Thunderbolt I/O', 'Ergonomic Desk Stand'],
  },
];

const BRAND_NAMES = [
  'Apple', 'ASUS', 'Dell', 'Lenovo', 'HP', 'LG', 'Samsung', 'BenQ', 'NVIDIA', 'AMD',
  'Corsair', 'Crucial', 'Noctua', 'Western Digital', 'SanDisk', 'Seagate', 'Logitech',
  'Keychron', 'Razer', 'HyperX', 'Elgato', 'CalDigit', 'Anker', 'TwelveSouth', 'Lamicall',
];

const STOP_WORDS = new Set([
  'tư', 'vấn', 'cho', 'tôi', 'mình', 'cần', 'mua', 'tìm', 'loại', 'nào', 'tốt', 'nhất',
  'dưới', 'trên', 'khoảng', 'tầm', 'triệu', 'tr', 'vnd', 'với', 'để', 'làm', 'việc',
  'so', 'sánh', 'giữa', 'và', 'hay', 'khác', 'gì', 'nhau', 'nên', 'chọn', 'cái', 'con', 'mẫu',
  'recommend', 'suggest', 'best', 'good', 'for', 'under', 'over', 'around', 'need',
  'looking', 'want', 'buy', 'find', 'me', 'a', 'an', 'the', 'with', 'please', 'what', 'is',
  'compare', 'vs', 'versus', 'between', 'and', 'or', 'which', 'better',
]);

function detectLanguage(text = '', explicitLocale = '') {
  const viPattern =
    /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]|\b(triệu|máy tính|màn hình|bàn phím|chuột|ổ cứng|linh kiện|tư vấn|dưới|khoảng|giá|so sánh|bảo hành|đơn hàng|mã giảm|xin chào|chào|cấu hình)\b/i;
  if (viPattern.test(text)) return 'vi';
  if (explicitLocale === 'vi' || explicitLocale === 'en') return explicitLocale;
  return 'en';
}

function parseBudgetFromText(text = '') {
  const lower = String(text || '').toLowerCase();
  let maxBudget = null;
  let minBudget = null;

  // 1. Explicit range: "từ 25 đến 40 triệu", "20 - 35 triệu", "from 20m to 35m"
  const rangeMatch = lower.match(
    /(?:từ|from|between|khoảng từ)?\s*(\d+(?:[.,]\d+)?)\s*(triệu|tr|m|million|củ)?\s*(?:đến|tới|to|and|-|–|~)\s*(\d+(?:[.,]\d+)?)\s*(triệu|tr|m|million|củ)/i
  );
  if (rangeMatch) {
    const rawMin = parseFloat(rangeMatch[1].replace(',', '.'));
    const rawMax = parseFloat(rangeMatch[3].replace(',', '.'));
    if (!Number.isNaN(rawMin) && !Number.isNaN(rawMax)) {
      minBudget = rawMin < 500 ? Math.round(rawMin * 1_000_000) : Math.round(rawMin);
      maxBudget = rawMax < 500 ? Math.round(rawMax * 1_000_000) : Math.round(rawMax);
      return { minBudget, maxBudget };
    }
  }

  // 2. Ceiling / approximate: "dưới 30 triệu", "under 25tr", "tối đa 40m", "< 20 triệu"
  const underMatch = lower.match(
    /(?:dưới|tối đa|max|under|below|<|<=|tầm|khoảng|quanh|around)\s*(\d+(?:[.,]\d+)?)\s*(triệu|tr|m|million|củ)?/i
  );
  if (underMatch) {
    const rawNum = parseFloat(underMatch[1].replace(',', '.'));
    const unit = (underMatch[2] || '').toLowerCase();
    const amount =
      unit || rawNum < 500 ? Math.round(rawNum * 1_000_000) : Math.round(rawNum);
    if (
      lower.includes('tầm') ||
      lower.includes('khoảng') ||
      lower.includes('quanh') ||
      lower.includes('around')
    ) {
      minBudget = Math.round(amount * 0.65);
      maxBudget = Math.round(amount * 1.25);
    } else {
      maxBudget = amount;
    }
  }

  // 3. Floor: "trên 20 triệu", "over 30m", "từ 15 triệu"
  const overMatch = lower.match(
    /(?:trên|từ|over|above|>|>=)\s*(\d+(?:[.,]\d+)?)\s*(triệu|tr|m|million|củ)?/i
  );
  if (overMatch && !minBudget && !maxBudget) {
    const rawNum = parseFloat(overMatch[1].replace(',', '.'));
    const unit = (overMatch[2] || '').toLowerCase();
    minBudget = unit || rawNum < 500 ? Math.round(rawNum * 1_000_000) : Math.round(rawNum);
  }

  // 4. Standalone mention: "ngân sách 35 triệu", "budget 40m", "có 30 triệu"
  if (!minBudget && !maxBudget) {
    const standaloneMatch = lower.match(
      /(?:ngân sách|budget|với giá|mức giá|có)\s*(\d+(?:[.,]\d+)?)\s*(triệu|tr|m|million|củ)/i
    );
    if (standaloneMatch) {
      const rawNum = parseFloat(standaloneMatch[1].replace(',', '.'));
      if (!Number.isNaN(rawNum)) {
        maxBudget = rawNum < 500 ? Math.round(rawNum * 1_000_000) : Math.round(rawNum);
      }
    }
  }

  return { minBudget, maxBudget };
}

function parseHardwareIntent(message = '', explicitLocale = '', history = []) {
  const lower = String(message || '')
    .toLowerCase()
    .replace(/[_-]+/g, ' ');
  const language = detectLanguage(message, explicitLocale);
  const { minBudget, maxBudget } = parseBudgetFromText(message);

  let detectedCategory = null;
  let bestCatHits = 0;
  for (const cat of CATEGORY_HINTS) {
    const hits = cat.keywords.filter((kw) => lower.includes(kw)).length;
    if (hits > bestCatHits) {
      bestCatHits = hits;
      detectedCategory = cat.slug;
    }
  }

  let detectedBrand = null;
  for (const b of BRAND_NAMES) {
    if (lower.includes(b.toLowerCase())) {
      detectedBrand = b;
      break;
    }
  }
  if (
    !detectedBrand &&
    /\b(macbook|imac|mac studio|mac mini|mac pro|studio display|magic keyboard|magic mouse|magic trackpad|m3|m4|m5)\b/i.test(
      lower
    )
  ) {
    detectedBrand = 'Apple';
  }

  let useCase = 'general';
  if (/(gaming|game|fps|esports|rtx|chiến game|chơi game|240hz|144hz)/i.test(lower)) {
    useCase = 'gaming';
  } else if (
    /(render|3d|video|premiere|davinci|design|đồ họa|dựng phim|chỉnh ảnh|creator|studio|color|màu)/i.test(
      lower
    )
  ) {
    useCase = 'creator';
  } else if (
    /(code|coding|dev|developer|programming|lập trình|kỹ sư|linux|docker|ai|machine learning|xcode)/i.test(
      lower
    )
  ) {
    useCase = 'programming';
  } else if (
    /(office|work|student|ultrabook|lightweight|văn phòng|sinh viên|mỏng nhẹ|học tập|di chuyển)/i.test(
      lower
    )
  ) {
    useCase = 'productivity';
  }

  let actionType = 'product_recommendation';
  const orderCodeMatch = String(message || '').match(/\b(AEVO-[A-Z0-9-]+)\b/i);

  if (
    orderCodeMatch ||
    /(kiểm tra đơn|tra cứu đơn|tình trạng đơn|đơn hàng của tôi|theo dõi đơn|track.*order|order status|where is my order|my order)/i.test(
      lower
    )
  ) {
    actionType = 'order_tracking';
  } else if (
    /(mã giảm giá|voucher|coupon|khuyến mãi|code giảm|discount code|promo code|điểm thưởng|loyalty|tích điểm|ưu đãi)/i.test(
      lower
    ) &&
    !detectedCategory
  ) {
    actionType = 'discount_loyalty';
  } else if (
    /(chính sách|bảo hành|đổi trả|hoàn tiền|vận chuyển|giao hàng|phí ship|free ship|thanh toán|trả góp|xuất hóa đơn|vat|warranty|shipping policy|return policy|payment method|refund)/i.test(
      lower
    ) &&
    !detectedCategory
  ) {
    actionType = 'policy_support';
  } else if (
    /(so sánh|khác nhau|khác gì|đặt lên bàn cân|nên mua .* hay|nên chọn .* hay|\bvs\b|versus|compare|comparison|difference between|which is better)/i.test(
      lower
    )
  ) {
    actionType = 'comparison';
  } else if (
    /(combo|trọn bộ|bộ máy|góc làm việc|setup|build pc|build cấu hình|full bộ|hệ sinh thái)/i.test(
      lower
    )
  ) {
    actionType = 'setup_bundle';
  } else if (
    /^(xin chào|chào|chào bạn|chào shop|chào ad|hi|hello|hey|alo|bạn là ai|bạn làm được gì|giúp mình|help|what can you do)[\s!?.,]*$/i.test(
      String(message || '').trim()
    )
  ) {
    actionType = 'greeting_help';
  }

  const isFollowUp =
    /(còn mẫu nào|rẻ hơn|cao hơn|tốt hơn|cái đầu|cái thứ|mẫu đầu|mẫu số|con đầu|con thứ|sản phẩm này|máy này|chiếc này|first one|second one|cheaper|other option|more expensive|what about|tell me more)/i.test(
      lower
    );

  if (!detectedCategory && Array.isArray(history) && history.length > 0 && isFollowUp) {
    for (let i = history.length - 1; i >= 0; i -= 1) {
      const turn = history[i];
      if (turn?.intent?.detectedCategory) {
        detectedCategory = turn.intent.detectedCategory;
        break;
      }
      if (Array.isArray(turn?.recommendations) && turn.recommendations[0]?.categorySlug) {
        detectedCategory = turn.recommendations[0].categorySlug;
        break;
      }
    }
  }

  const tokens = lower
    .replace(/[^\p{L}\p{N}\s.-]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));

  return {
    language,
    actionType,
    isFollowUp,
    orderCode: orderCodeMatch ? orderCodeMatch[1].toUpperCase() : null,
    detectedCategory,
    detectedBrand,
    useCase,
    minBudget,
    maxBudget,
    keywords: tokens.slice(0, 6),
  };
}

function formatVndPrice(price) {
  return `${Math.round(Number(price) || 0).toLocaleString('vi-VN')} ₫`;
}

function enrichProductForAdvisor(p, { targetMaxPrice, useCase, language, queryLower = '' }) {
  const activeVariants = Array.isArray(p.variants)
    ? p.variants.filter((v) => v.isActive !== false && (v.inventory === undefined || v.inventory > 0))
    : [];
  const allVariants = activeVariants.length > 0 ? activeVariants : p.variants || [];

  let matchedVariant = allVariants[0] || null;
  if (allVariants.length > 1) {
    const withinBudget = targetMaxPrice
      ? allVariants.filter((v) => Number(v.price) <= targetMaxPrice)
      : allVariants;
    const pool = withinBudget.length > 0 ? withinBudget : allVariants;

    const specToks = [
      '64gb', '48gb', '36gb', '32gb', '24gb', '16gb', '2tb', '1tb', '512gb',
      'm5 max', 'm5 pro', 'm4 max', 'm3 max',
    ];
    const requestedSpec = specToks.find((st) => queryLower.includes(st));
    if (requestedSpec) {
      const specHit = pool.find((v) => String(v.name || '').toLowerCase().includes(requestedSpec));
      if (specHit) matchedVariant = specHit;
    } else if (targetMaxPrice && withinBudget.length > 0) {
      matchedVariant = withinBudget[withinBudget.length - 1];
    }
  }

  const basePrice = Number(p.price ?? matchedVariant?.price ?? 0);
  const comparePrice = Number(matchedVariant?.comparePrice ?? p.comparePrice ?? 0);
  const discountPercent =
    comparePrice > basePrice
      ? Math.round(((comparePrice - basePrice) / comparePrice) * 100)
      : 0;

  const descLines = String(p.description || '')
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  const primarySpecLine = descLines[0] || '';
  const secondarySpecLine = descLines[1] || '';

  const reasonVi =
    useCase === 'gaming'
      ? `Hiệu năng đồ họa & tần số quét cao từ ${p.brand}, tối ưu chiến game AAA / Esports`
      : useCase === 'programming'
      ? `Đa nhiệm mượt mà, băng thông bộ nhớ lớn cho lập trình, Docker & AI/ML`
      : useCase === 'creator'
      ? `Chuẩn màu Studio & sức mạnh render 3D / dựng phim 4K–8K chuyên nghiệp`
      : useCase === 'productivity'
      ? `Thiết kế tinh gọn, pin bền bỉ & độ ổn định cao cho công việc di động`
      : `Sản phẩm ${p.brand} đầu bảng trong danh mục ${p.category}`;

  const reasonEn =
    useCase === 'gaming'
      ? `High-refresh performance by ${p.brand}, engineered for modern AAA & competitive gaming`
      : useCase === 'programming'
      ? `Sustained multi-core throughput & fast memory ideal for dev, Docker & AI workflows`
      : useCase === 'creator'
      ? `Reference color accuracy and hardware acceleration for 3D & 8K studio creation`
      : useCase === 'productivity'
      ? `Refined portability, all-day endurance, and whisper-quiet acoustics`
      : `Flagship ${p.brand} essential in ${p.category}`;

  return {
    id: p.id,
    name: p.name,
    slug: p.slug,
    brand: p.brand,
    category: p.category,
    categorySlug: p.categorySlug,
    price: basePrice,
    formattedPrice: formatVndPrice(basePrice),
    comparePrice: comparePrice > basePrice ? comparePrice : null,
    formattedComparePrice: comparePrice > basePrice ? formatVndPrice(comparePrice) : null,
    discountPercent,
    image: p.image,
    averageRating: p.averageRating || 4.8,
    reviewCount: p.reviewCount || 0,
    inStock: p.inStock !== false,
    totalInventory: p.totalInventory || 0,
    isBestSeller: Boolean(p.isBestSeller),
    isNewArrival: Boolean(p.isNewArrival),
    variantCount: allVariants.length,
    defaultVariantId: matchedVariant?.id || null,
    matchedVariantName: matchedVariant?.name || null,
    matchedVariantPrice: matchedVariant?.price ? Number(matchedVariant.price) : basePrice,
    formattedMatchedVariantPrice: formatVndPrice(matchedVariant?.price ?? basePrice),
    primarySpecLine,
    secondarySpecLine,
    matchReason: language === 'vi' ? reasonVi : reasonEn,
  };
}

module.exports = {
  CATEGORY_HINTS,
  BRAND_NAMES,
  detectLanguage,
  parseBudgetFromText,
  parseHardwareIntent,
  formatVndPrice,
  enrichProductForAdvisor,
};
