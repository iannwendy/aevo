import enDictionary from './en.js';
import viDictionary from './vi.js';
import {
  SUPPORTED_LOCALES,
  DEFAULT_LOCALE,
  LOCALE_COOKIE_NAME,
  CATEGORY_TRANSLATIONS,
  normalizeLocale,
  localizeCategoryName,
  localizeCategoryDescription,
  localizeCategorySubtitle,
  formatAevoTitle,
  translateWithDict,
} from './shared.js';

export const dictionaries = {
  en: enDictionary,
  vi: viDictionary,
};

export function translate(locale, key, params = {}) {
  const lang = normalizeLocale(locale);
  const primary = dictionaries[lang] || enDictionary;
  return translateWithDict(primary, enDictionary, key, params);
}

export {
  SUPPORTED_LOCALES,
  DEFAULT_LOCALE,
  LOCALE_COOKIE_NAME,
  CATEGORY_TRANSLATIONS,
  normalizeLocale,
  localizeCategoryName,
  localizeCategoryDescription,
  localizeCategorySubtitle,
  formatAevoTitle,
};
