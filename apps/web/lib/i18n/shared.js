export const SUPPORTED_LOCALES = ['en', 'vi'];
export const DEFAULT_LOCALE = 'en';
export const LOCALE_COOKIE_NAME = 'aevo_locale';

export function normalizeLocale(input) {
  if (!input || typeof input !== 'string') return DEFAULT_LOCALE;
  const lower = input.trim().toLowerCase();
  if (lower === 'vi' || lower === 'vie' || lower.startsWith('vi-')) {
    return 'vi';
  }
  return 'en';
}

export const CATEGORY_TRANSLATIONS = {
  laptops: {
    en: {
      name: 'Laptops',
      description: 'Apple MacBook Pro M5, MacBook Air M5, MacBook Neo & flagship portable workstations.',
      subtitle: 'Apple Silicon M5, M5 Pro, M5 Max, M4 & A18 Pro MacBooks alongside pro ultrabooks.',
    },
    vi: {
      name: 'Laptop',
      description: 'Apple MacBook Pro M5, MacBook Air M5, MacBook Neo & máy trạm di động đầu bảng.',
      subtitle: 'Thế hệ MacBook chip M5, M5 Pro, M5 Max, M4 & A18 Pro cùng các dòng laptop cao cấp.',
    },
  },
  components: {
    en: {
      name: 'Components',
      description: 'Apple Mac Studio, Mac mini, iMac 24", Mac Pro & flagship desktop hardware.',
      subtitle: 'Apple Silicon desktop systems (M5 Ultra, M5 Max, M5 Pro) and flagship PC components.',
    },
    vi: {
      name: 'Linh kiện',
      description: 'Apple Mac Studio, Mac mini, iMac 24", Mac Pro & linh kiện máy bàn đầu bảng.',
      subtitle: 'Hệ thống máy bàn Apple Silicon (M5 Ultra, M5 Max, M5 Pro) và linh kiện hiệu năng cao.',
    },
  },
  monitors: {
    en: {
      name: 'Monitors',
      description: 'Apple Studio Display XDR, Pro Display XDR & colour-accurate 5K/6K studio displays.',
      subtitle: 'Apple 5K & 6K Retina XDR reference monitors with Nano-texture glass and Thunderbolt 5.',
    },
    vi: {
      name: 'Màn hình',
      description: 'Apple Studio Display XDR, Pro Display XDR & màn hình đồ họa 5K/6K chuẩn studio.',
      subtitle: 'Màn hình tham chiếu Apple 5K & 6K Retina XDR kính Nano-texture và cổng Thunderbolt 5.',
    },
  },
  storage: {
    en: {
      name: 'Storage',
      description: 'Apple Mac Pro & Mac Studio SSD upgrade kits, Thunderbolt 5 NVMe & studio RAID.',
      subtitle: 'Official Apple SSD expansion modules, USB4 portable SSDs, and Thunderbolt studio arrays.',
    },
    vi: {
      name: 'Lưu trữ',
      description: 'Bộ nâng cấp SSD Apple Mac Pro & Mac Studio, ổ cứng NVMe Thunderbolt 5 & RAID studio.',
      subtitle: 'Module SSD chính hãng Apple, ổ cứng di động USB4 và hệ thống lưu trữ Thunderbolt.',
    },
  },
  peripherals: {
    en: {
      name: 'Peripherals',
      description: 'Apple Magic Keyboard Touch ID, Magic Trackpad, Magic Mouse & studio desk gear.',
      subtitle: 'Apple Magic USB-C keyboards, Force Touch trackpads, and precision workstation peripherals.',
    },
    vi: {
      name: 'Thiết bị ngoại vi',
      description: 'Apple Magic Keyboard Touch ID, Magic Trackpad, Magic Mouse & ngoại vi máy tính.',
      subtitle: 'Bộ bàn phím chuột Apple Magic USB-C, bàn di Force Touch và thiết bị ngoại vi chuẩn xác.',
    },
  },
  accessories: {
    en: {
      name: 'Accessories',
      description: 'Apple Thunderbolt 5 Pro docks, braided cables, USB-C hubs & workspace stands.',
      subtitle: 'Official Apple Thunderbolt 5 docks, MagSafe 3 leads, Pro Stands, and 240W USB-C cables.',
    },
    vi: {
      name: 'Phụ kiện',
      description: 'Dock Apple Thunderbolt 5 Pro, cáp bện, cổng chuyển USB-C & chân đế Pro.',
      subtitle: 'Dock Thunderbolt 5, cáp MagSafe 3, chân đế Pro Stand và cáp truyền tải 240W USB-C.',
    },
  },
  hardware: {
    en: {
      name: 'Hardware',
      description: 'Curated Apple & pro computing hardware.',
      subtitle: 'Curated Apple & pro computing hardware.',
    },
    vi: {
      name: 'Phần cứng',
      description: 'Phần cứng Apple & máy tính chuyên nghiệp tuyển chọn.',
      subtitle: 'Phần cứng Apple & máy tính chuyên nghiệp tuyển chọn.',
    },
  },
};

export function localizeCategoryName(slugOrName, locale = DEFAULT_LOCALE) {
  if (!slugOrName) return '';
  const lang = normalizeLocale(locale);
  const key = String(slugOrName).trim().toLowerCase();
  if (lang === 'en') {
    return slugOrName === key && CATEGORY_TRANSLATIONS[key]?.en?.name
      ? CATEGORY_TRANSLATIONS[key].en.name
      : slugOrName;
  }
  return CATEGORY_TRANSLATIONS[key]?.vi?.name || slugOrName;
}

export function localizeCategoryDescription(slug, fallbackDescription, locale = DEFAULT_LOCALE) {
  const lang = normalizeLocale(locale);
  if (lang === 'en') return fallbackDescription || '';
  const key = String(slug || '').trim().toLowerCase();
  return CATEGORY_TRANSLATIONS[key]?.vi?.description || fallbackDescription || '';
}

export function localizeCategorySubtitle(slug, fallbackSubtitle, locale = DEFAULT_LOCALE) {
  const lang = normalizeLocale(locale);
  if (lang === 'en') return fallbackSubtitle || '';
  const key = String(slug || '').trim().toLowerCase();
  return CATEGORY_TRANSLATIONS[key]?.vi?.subtitle || fallbackSubtitle || '';
}

export function formatAevoTitle(pageName) {
  const clean = typeof pageName === 'string' ? pageName.trim() : '';
  return clean ? `AEVO - ${clean}` : 'AEVO';
}

const flatDictCache = new WeakMap();

/**
 * Compiles a nested dictionary object into a flat `Map<string, string>` once
 * per dictionary reference so every `t('section.key')` lookup is O(1).
 */
export function getFlatDictionaryMap(dictObj) {
  if (!dictObj || typeof dictObj !== 'object') return new Map();
  const existing = flatDictCache.get(dictObj);
  if (existing) return existing;

  const flat = new Map();
  const stack = [{ prefix: '', node: dictObj }];
  while (stack.length > 0) {
    const { prefix, node } = stack.pop();
    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      const val = node[k];
      const fullKey = prefix ? `${prefix}.${k}` : k;
      if (typeof val === 'string') {
        flat.set(fullKey, val);
      } else if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
        stack.push({ prefix: fullKey, node: val });
      }
    }
  }

  flatDictCache.set(dictObj, flat);
  return flat;
}

export function translateWithDict(primaryDict, fallbackDict, key, params) {
  if (!key) return '';
  const primaryFlat = getFlatDictionaryMap(primaryDict);
  let template = primaryFlat.get(key);
  if (template === undefined && fallbackDict && fallbackDict !== primaryDict) {
    template = getFlatDictionaryMap(fallbackDict).get(key);
  }
  if (typeof template !== 'string') {
    return key;
  }
  if (!params || !template.includes('{')) {
    return template;
  }
  return template.replace(/\{(\w+)\}/g, (_, token) =>
    params[token] !== undefined && params[token] !== null ? String(params[token]) : `{${token}}`
  );
}
