const vnAdminUnits = require('./vn-admin-units.json');

const MAJOR_CITY_CODES = new Set(['79', '01', '48', '31', '92', '46']);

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

const provinceByCode = new Map();
const provinceExactMap = new Map();
const ALL_INDEXED_WARDS = [];

const INDEXED_PROVINCES = vnAdminUnits.map((p) => {
  const normName = normalizeSearchText(p.name);
  const normNameEn = normalizeSearchText(p.nameEn);
  const normShort = normalizeSearchText(p.shortName);
  const normShortEn = normalizeSearchText(p.shortNameEn);
  const searchKey = normalizeSearchText(
    `${p.name} ${p.nameEn} ${p.shortName} ${p.shortNameEn} ${p.code}`
  );

  const wardExactMap = new Map();
  let phuong = 0;
  let xa = 0;
  let dacKhu = 0;

  const indexedWards = (p.wards || []).map((w) => {
    if (w.unit === 'Phường') phuong++;
    else if (w.unit === 'Xã') xa++;
    else if (w.unit === 'Đặc khu') dacKhu++;

    const wNormName = normalizeSearchText(w.name);
    const wNormNameEn = normalizeSearchText(w.nameEn);
    const wNormShort = normalizeSearchText(w.shortName);
    const wNormShortEn = normalizeSearchText(w.shortNameEn);
    const wSearch = `${wNormName} ${wNormNameEn} ${wNormShort} ${wNormShortEn} ${normName}`;

    const indexedWard = {
      ...w,
      provinceCode: p.code,
      provinceName: p.name,
      provinceNameEn: p.nameEn,
      _normName: wNormName,
      _normNameEn: wNormNameEn,
      _search: wSearch,
    };

    if (wNormName && !wardExactMap.has(wNormName)) wardExactMap.set(wNormName, indexedWard);
    if (wNormNameEn && !wardExactMap.has(wNormNameEn)) wardExactMap.set(wNormNameEn, indexedWard);
    if (wNormShort && !wardExactMap.has(wNormShort)) wardExactMap.set(wNormShort, indexedWard);
    if (wNormShortEn && !wardExactMap.has(wNormShortEn)) wardExactMap.set(wNormShortEn, indexedWard);

    ALL_INDEXED_WARDS.push(indexedWard);
    return indexedWard;
  });

  const indexedProvince = {
    ...p,
    wards: indexedWards,
    _normName: normName,
    _normNameEn: normNameEn,
    _normShort: normShort,
    _normShortEn: normShortEn,
    _search: searchKey,
    _wardExactMap: wardExactMap,
    _unitCounts: {
      all: indexedWards.length,
      phuong,
      xa,
      dacKhu,
    },
  };

  provinceByCode.set(p.code, indexedProvince);
  for (const key of [normName, normNameEn, normShort, normShortEn]) {
    if (key && !provinceExactMap.has(key)) {
      provinceExactMap.set(key, indexedProvince);
    }
  }

  return indexedProvince;
});

// Common city aliases -> O(1) exact lookup
const hcmProvince = provinceByCode.get('79');
if (hcmProvince) {
  for (const alias of ['hcm', 'tp hcm', 'tphcm', 'sai gon']) {
    provinceExactMap.set(alias, hcmProvince);
  }
}
const hnProvince = provinceByCode.get('01');
if (hnProvince) {
  for (const alias of ['hn', 'tp hn', 'hanoi']) {
    provinceExactMap.set(alias, hnProvince);
  }
}

const MAJOR_CITIES = INDEXED_PROVINCES.filter((p) => MAJOR_CITY_CODES.has(p.code));

function findMatchingProvince(cityValue) {
  if (!cityValue) return null;
  const norm = normalizeSearchText(cityValue);
  if (!norm) return null;

  const exact = provinceExactMap.get(norm);
  if (exact) return exact;

  for (let i = 0; i < INDEXED_PROVINCES.length; i++) {
    const p = INDEXED_PROVINCES[i];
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

function resolveIndexedProvince(province) {
  if (!province) return null;
  if (province._wardExactMap) return province;
  return provinceByCode.get(province.code) || findMatchingProvince(province.name);
}

function findMatchingWard(province, wardValue) {
  if (!province || !wardValue) return null;
  const norm = normalizeSearchText(wardValue);
  if (!norm) return null;

  const indexedProv = resolveIndexedProvince(province);
  if (!indexedProv) return null;

  const exact = indexedProv._wardExactMap.get(norm);
  if (exact) return exact;

  if (norm.length < 3) return null;
  const wards = indexedProv.wards;
  for (let i = 0; i < wards.length; i++) {
    const w = wards[i];
    if (w._normName.includes(norm) || w._normNameEn.includes(norm)) {
      return w;
    }
  }
  return null;
}

function formatVnAddress(addr, separator = ', ') {
  if (!addr) return '';
  const street = String(addr.address || '').trim();
  const matchedProvince = findMatchingProvince(addr.city);
  const matchedWard = findMatchingWard(matchedProvince, addr.ward);

  const validWard = matchedWard ? matchedWard.name : '';
  const validCity = matchedProvince
    ? matchedProvince.name
    : String(addr.city || '').trim();

  return [street, validWard, validCity].filter(Boolean).join(separator);
}

function searchProvinces(rawQuery) {
  const norm = normalizeSearchText(rawQuery);
  if (!norm) return INDEXED_PROVINCES;

  const aliasExact =
    norm === 'hcm' || norm === 'tphcm' || norm === 'sai gon' || norm === 'hn'
      ? provinceExactMap.get(norm)
      : null;

  const out = [];
  for (let i = 0; i < INDEXED_PROVINCES.length; i++) {
    const p = INDEXED_PROVINCES[i];
    if ((aliasExact && p.code === aliasExact.code) || p._search.includes(norm)) {
      out.push(p);
    }
  }
  return out;
}

function searchWards({ province, query, unitFilter = 'ALL', limit = 120 }) {
  const indexedProv = resolveIndexedProvince(province);
  const source = indexedProv ? indexedProv.wards : ALL_INDEXED_WARDS;
  const norm = normalizeSearchText(query);
  const cap = indexedProv ? source.length : norm ? limit : Math.min(limit, 100);

  if (unitFilter === 'ALL' && !norm) {
    return indexedProv ? source : source.slice(0, cap);
  }

  const out = [];
  for (let i = 0; i < source.length; i++) {
    const w = source[i];
    if (unitFilter !== 'ALL' && w.unit !== unitFilter) continue;
    if (norm && !w._search.includes(norm)) continue;
    out.push(w);
    if (!indexedProv && out.length >= cap) break;
  }
  return out;
}

module.exports = {
  MAJOR_CITY_CODES,
  MAJOR_CITIES,
  INDEXED_PROVINCES,
  ALL_INDEXED_WARDS,
  normalizeSearchText,
  findMatchingProvince,
  findMatchingWard,
  formatVnAddress,
  searchProvinces,
  searchWards,
};
