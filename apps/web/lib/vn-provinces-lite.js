/**
 * Lightweight (~4 KB) zero-dependency 34-province Vietnam administrative lookup
 * & address formatter.
 *
 * Eliminates the 813.8 KB `vn-admin-units.json` payload from initial First Load JS
 * across read-only pages (`/account/profile`, `/account/orders/[id]`, `/admin/orders/[id]`)
 * and provides instant 0ms synchronous province resolution before the full 3,321-ward
 * chunk finishes lazy-loading in `VnAddressSelector`.
 */

const MAJOR_CITY_CODES = new Set(['79', '01', '48', '31', '92', '46']);

const RAW_PROVINCES = [
  { code: '79', name: 'Thành phố Hồ Chí Minh', nameEn: 'Ho Chi Minh City', shortName: 'Hồ Chí Minh', shortNameEn: 'Ho Chi Minh', wardCount: 168, firstWard: 'Phường Thủ Dầu Một' },
  { code: '01', name: 'Thành phố Hà Nội', nameEn: 'Ha Noi City', shortName: 'Hà Nội', shortNameEn: 'Ha Noi', wardCount: 126, firstWard: 'Phường Ba Đình' },
  { code: '48', name: 'Thành phố Đà Nẵng', nameEn: 'Da Nang City', shortName: 'Đà Nẵng', shortNameEn: 'Da Nang', wardCount: 94, firstWard: 'Phường Hải Vân' },
  { code: '31', name: 'Thành phố Hải Phòng', nameEn: 'Hai Phong City', shortName: 'Hải Phòng', shortNameEn: 'Hai Phong', wardCount: 114, firstWard: 'Phường Thành Đông' },
  { code: '92', name: 'Thành phố Cần Thơ', nameEn: 'Can Tho City', shortName: 'Cần Thơ', shortNameEn: 'Can Tho', wardCount: 103, firstWard: 'Phường Cái Khế' },
  { code: '46', name: 'Thành phố Huế', nameEn: 'Hue City', shortName: 'Huế', shortNameEn: 'Hue', wardCount: 40, firstWard: 'Phường Phú Xuân' },
  { code: '91', name: 'Tỉnh An Giang', nameEn: 'An Giang Province', shortName: 'An Giang', shortNameEn: 'An Giang', wardCount: 102, firstWard: 'Phường Bình Đức' },
  { code: '24', name: 'Tỉnh Bắc Ninh', nameEn: 'Bac Ninh Province', shortName: 'Bắc Ninh', shortNameEn: 'Bac Ninh', wardCount: 99, firstWard: 'Xã Mỹ Thái' },
  { code: '96', name: 'Tỉnh Cà Mau', nameEn: 'Ca Mau Province', shortName: 'Cà Mau', shortNameEn: 'Ca Mau', wardCount: 64, firstWard: 'Phường Bạc Liêu' },
  { code: '04', name: 'Tỉnh Cao Bằng', nameEn: 'Cao Bang Province', shortName: 'Cao Bằng', shortNameEn: 'Cao Bang', wardCount: 56, firstWard: 'Phường Thục Phán' },
  { code: '66', name: 'Tỉnh Đắk Lắk', nameEn: 'Dak Lak Province', shortName: 'Đắk Lắk', shortNameEn: 'Dak Lak', wardCount: 102, firstWard: 'Phường Tuy Hòa' },
  { code: '11', name: 'Tỉnh Điện Biên', nameEn: 'Dien Bien Province', shortName: 'Điện Biên', shortNameEn: 'Dien Bien', wardCount: 45, firstWard: 'Phường Điện Biên Phủ' },
  { code: '75', name: 'Tỉnh Đồng Nai', nameEn: 'Dong Nai Province', shortName: 'Đồng Nai', shortNameEn: 'Dong Nai', wardCount: 95, firstWard: 'Phường Bình Phước' },
  { code: '82', name: 'Tỉnh Đồng Tháp', nameEn: 'Dong Thap Province', shortName: 'Đồng Tháp', shortNameEn: 'Dong Thap', wardCount: 102, firstWard: 'Xã An Phước' },
  { code: '52', name: 'Tỉnh Gia Lai', nameEn: 'Gia Lai Province', shortName: 'Gia Lai', shortNameEn: 'Gia Lai', wardCount: 135, firstWard: 'Phường Quy Nhơn Bắc' },
  { code: '42', name: 'Tỉnh Hà Tĩnh', nameEn: 'Ha Tinh Province', shortName: 'Hà Tĩnh', shortNameEn: 'Ha Tinh', wardCount: 69, firstWard: 'Phường Thành Sen' },
  { code: '33', name: 'Tỉnh Hưng Yên', nameEn: 'Hung Yen Province', shortName: 'Hưng Yên', shortNameEn: 'Hung Yen', wardCount: 104, firstWard: 'Phường Phố Hiến' },
  { code: '56', name: 'Tỉnh Khánh Hòa', nameEn: 'Khanh Hoa Province', shortName: 'Khánh Hòa', shortNameEn: 'Khanh Hoa', wardCount: 65, firstWard: 'Phường Bắc Nha Trang' },
  { code: '12', name: 'Tỉnh Lai Châu', nameEn: 'Lai Chau Province', shortName: 'Lai Châu', shortNameEn: 'Lai Chau', wardCount: 38, firstWard: 'Phường Đoàn Kết' },
  { code: '20', name: 'Tỉnh Lạng Sơn', nameEn: 'Lang Son Province', shortName: 'Lạng Sơn', shortNameEn: 'Lang Son', wardCount: 65, firstWard: 'Phường Đông Kinh' },
  { code: '15', name: 'Tỉnh Lào Cai', nameEn: 'Lao Cai Province', shortName: 'Lào Cai', shortNameEn: 'Lao Cai', wardCount: 99, firstWard: 'Phường Lào Cai' },
  { code: '68', name: 'Tỉnh Lâm Đồng', nameEn: 'Lam Dong Province', shortName: 'Lâm Đồng', shortNameEn: 'Lam Dong', wardCount: 124, firstWard: 'Phường Mũi Né' },
  { code: '40', name: 'Tỉnh Nghệ An', nameEn: 'Nghe An Province', shortName: 'Nghệ An', shortNameEn: 'Nghe An', wardCount: 130, firstWard: 'Phường Thành Vinh' },
  { code: '37', name: 'Tỉnh Ninh Bình', nameEn: 'Ninh Binh Province', shortName: 'Ninh Bình', shortNameEn: 'Ninh Binh', wardCount: 129, firstWard: 'Phường Phủ Lý' },
  { code: '25', name: 'Tỉnh Phú Thọ', nameEn: 'Phu Tho Province', shortName: 'Phú Thọ', shortNameEn: 'Phu Tho', wardCount: 148, firstWard: 'Xã Kim Bôi' },
  { code: '51', name: 'Tỉnh Quảng Ngãi', nameEn: 'Quang Ngai Province', shortName: 'Quảng Ngãi', shortNameEn: 'Quang Ngai', wardCount: 96, firstWard: 'Phường Cẩm Thành' },
  { code: '22', name: 'Tỉnh Quảng Ninh', nameEn: 'Quang Ninh Province', shortName: 'Quảng Ninh', shortNameEn: 'Quang Ninh', wardCount: 54, firstWard: 'Phường Hà Tu' },
  { code: '44', name: 'Tỉnh Quảng Trị', nameEn: 'Quang Tri Province', shortName: 'Quảng Trị', shortNameEn: 'Quang Tri', wardCount: 78, firstWard: 'Phường Đồng Thuận' },
  { code: '14', name: 'Tỉnh Sơn La', nameEn: 'Son La Province', shortName: 'Sơn La', shortNameEn: 'Son La', wardCount: 75, firstWard: 'Phường Tô Hiệu' },
  { code: '80', name: 'Tỉnh Tây Ninh', nameEn: 'Tay Ninh Province', shortName: 'Tây Ninh', shortNameEn: 'Tay Ninh', wardCount: 96, firstWard: 'Phường Tân Ninh' },
  { code: '19', name: 'Tỉnh Thái Nguyên', nameEn: 'Thai Nguyen Province', shortName: 'Thái Nguyên', shortNameEn: 'Thai Nguyen', wardCount: 92, firstWard: 'Phường Đức Xuân' },
  { code: '38', name: 'Tỉnh Thanh Hóa', nameEn: 'Thanh Hoa Province', shortName: 'Thanh Hóa', shortNameEn: 'Thanh Hoa', wardCount: 166, firstWard: 'Phường Hàm Rồng' },
  { code: '08', name: 'Tỉnh Tuyên Quang', nameEn: 'Tuyen Quang Province', shortName: 'Tuyên Quang', shortNameEn: 'Tuyen Quang', wardCount: 124, firstWard: 'Phường Hà Giang 2' },
  { code: '86', name: 'Tỉnh Vĩnh Long', nameEn: 'Vinh Long Province', shortName: 'Vĩnh Long', shortNameEn: 'Vinh Long', wardCount: 124, firstWard: 'Phường Phú Khương' },
];

function normalizeSearchText(str) {
  if (!str) return '';
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const provinceByCodeLite = new Map();
const provinceExactMapLite = new Map();

const PROVINCES_LITE = RAW_PROVINCES.map((p) => {
  const normName = normalizeSearchText(p.name);
  const normNameEn = normalizeSearchText(p.nameEn);
  const normShort = normalizeSearchText(p.shortName);
  const normShortEn = normalizeSearchText(p.shortNameEn);
  const searchKey = normalizeSearchText(
    `${p.name} ${p.nameEn} ${p.shortName} ${p.shortNameEn} ${p.code}`
  );

  const entry = {
    ...p,
    _normName: normName,
    _normNameEn: normNameEn,
    _normShort: normShort,
    _normShortEn: normShortEn,
    _search: searchKey,
  };

  provinceByCodeLite.set(p.code, entry);
  for (const key of [normName, normNameEn, normShort, normShortEn]) {
    if (key && !provinceExactMapLite.has(key)) {
      provinceExactMapLite.set(key, entry);
    }
  }
  return entry;
});

const hcmLite = provinceByCodeLite.get('79');
if (hcmLite) {
  for (const alias of ['hcm', 'tp hcm', 'tphcm', 'sai gon']) {
    provinceExactMapLite.set(alias, hcmLite);
  }
}
const hnLite = provinceByCodeLite.get('01');
if (hnLite) {
  for (const alias of ['hn', 'tp hn', 'hanoi']) {
    provinceExactMapLite.set(alias, hnLite);
  }
}

const MAJOR_CITIES_LITE = PROVINCES_LITE.filter((p) => MAJOR_CITY_CODES.has(p.code));

function findMatchingProvinceLite(cityValue) {
  if (!cityValue) return null;
  const norm = normalizeSearchText(cityValue);
  if (!norm) return null;

  const exact = provinceExactMapLite.get(norm);
  if (exact) return exact;

  for (let i = 0; i < PROVINCES_LITE.length; i++) {
    const p = PROVINCES_LITE[i];
    if (
      p._normName.includes(norm) ||
      p._normNameEn.includes(norm) ||
      (norm.length >= 4 && norm.includes(p._normShort))
    ) {
      return p;
    }
  }
  return null;
}

function searchProvincesLite(rawQuery) {
  const norm = normalizeSearchText(rawQuery);
  if (!norm) return PROVINCES_LITE;

  const aliasExact =
    norm === 'hcm' || norm === 'tphcm' || norm === 'sai gon' || norm === 'hn'
      ? provinceExactMapLite.get(norm)
      : null;

  const out = [];
  for (let i = 0; i < PROVINCES_LITE.length; i++) {
    const p = PROVINCES_LITE[i];
    if ((aliasExact && p.code === aliasExact.code) || p._search.includes(norm)) {
      out.push(p);
    }
  }
  return out;
}

/**
 * Checks whether a ward label conforms to Vietnam's 2-tier commune-level units
 * (Phường / Xã / Đặc khu) rather than legacy district-level labels (Quận / Huyện / Thị xã).
 */
function isValidTwoTierWardLabel(wardValue) {
  if (!wardValue || typeof wardValue !== 'string') return false;
  const trimmed = wardValue.trim();
  if (!trimmed || trimmed.length > 120) return false;
  if (/^(Quận|Huyện|Thị xã|District)\b/i.test(trimmed)) return false;
  return (
    /^(Phường|Xã|Đặc khu)\s+\S+/i.test(trimmed) ||
    /\b(Ward|Commune|Special Zone|Special administrative region)$/i.test(trimmed)
  );
}

function formatVnAddress(addr, separator = ', ') {
  if (!addr) return '';
  const street = String(addr.address || '').trim();
  const matchedProvince = findMatchingProvinceLite(addr.city);
  const validWard = isValidTwoTierWardLabel(addr.ward) ? String(addr.ward).trim() : '';
  const validCity = matchedProvince ? matchedProvince.name : String(addr.city || '').trim();

  return [street, validWard, validCity].filter(Boolean).join(separator);
}

module.exports = {
  MAJOR_CITY_CODES,
  PROVINCES_LITE,
  MAJOR_CITIES_LITE,
  normalizeSearchText,
  findMatchingProvinceLite,
  searchProvincesLite,
  isValidTwoTierWardLabel,
  formatVnAddress,
};
