'use client';

import { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import enDictionary from './en.js';
import {
  SUPPORTED_LOCALES,
  DEFAULT_LOCALE,
  LOCALE_COOKIE_NAME,
  normalizeLocale,
  localizeCategoryName,
  localizeCategoryDescription,
  localizeCategorySubtitle,
  formatAevoTitle,
  translateWithDict,
} from './shared.js';

const I18nContext = createContext(null);

let cachedViDict = null;
let viLoadPromise = null;

function loadViDictionary() {
  if (cachedViDict) return Promise.resolve(cachedViDict);
  if (!viLoadPromise) {
    viLoadPromise = import('./vi')
      .then((mod) => {
        cachedViDict = mod.default || mod.viDictionary || mod;
        return cachedViDict;
      })
      .catch((err) => {
        viLoadPromise = null;
        throw err;
      });
  }
  return viLoadPromise;
}

function readCookieLocale() {
  if (typeof document === 'undefined') return null;
  const match = document.cookie
    .split('; ')
    .find((row) => row.startsWith(`${LOCALE_COOKIE_NAME}=`));
  if (!match) return null;
  return normalizeLocale(decodeURIComponent(match.split('=')[1] || ''));
}

function writeClientLocale(locale) {
  const normalized = normalizeLocale(locale);
  if (typeof document !== 'undefined') {
    document.cookie = `${LOCALE_COOKIE_NAME}=${normalized}; path=/; max-age=31536000; SameSite=Lax`;
    if (document.documentElement) {
      document.documentElement.lang = normalized;
    }
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LOCALE_COOKIE_NAME, normalized);
    } catch {
      // Ignore storage quota / privacy errors
    }
  }
}

export function I18nProvider({
  initialLocale = DEFAULT_LOCALE,
  initialMessages = null,
  children,
}) {
  const normalizedInit = normalizeLocale(initialLocale);
  if (normalizedInit === 'vi' && initialMessages && !cachedViDict) {
    cachedViDict = initialMessages;
  }

  const [locale, setLocaleState] = useState(normalizedInit);
  const [viMessages, setViMessages] = useState(() =>
    normalizedInit === 'vi' && initialMessages ? initialMessages : cachedViDict
  );
  const desiredLocaleRef = useRef(normalizedInit);

  // Sync cookie/localStorage locale and lazily warm Vietnamese dictionary in idle time
  useEffect(() => {
    let active = true;
    const cookieLocale = readCookieLocale();
    let storedLocale = null;
    try {
      storedLocale = window.localStorage.getItem(LOCALE_COOKIE_NAME);
    } catch {
      storedLocale = null;
    }
    const resolved = normalizeLocale(cookieLocale || storedLocale || initialLocale);
    desiredLocaleRef.current = resolved;

    if (resolved !== locale) {
      setLocaleState(resolved);
    }
    writeClientLocale(resolved);

    if (resolved === 'vi' && !cachedViDict) {
      loadViDictionary()
        .then((dict) => {
          if (!active) return;
          setViMessages(dict);
        })
        .catch(() => {});
    }

    // Background idle prefetch so clicking VIE is instantaneous
    if (!cachedViDict && typeof window !== 'undefined') {
      const idleFn = () => {
        loadViDictionary()
          .then((dict) => {
            if (active) setViMessages(dict);
          })
          .catch(() => {});
      };
      if (typeof window.requestIdleCallback === 'function') {
        const id = window.requestIdleCallback(idleFn, { timeout: 1500 });
        return () => {
          active = false;
          window.cancelIdleCallback?.(id);
        };
      }
      const timer = setTimeout(idleFn, 250);
      return () => {
        active = false;
        clearTimeout(timer);
      };
    }
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setLocale = useCallback((nextLocale) => {
    const normalized = normalizeLocale(nextLocale);
    desiredLocaleRef.current = normalized;

    // Synchronously update React state, <html lang>, cookie, and event so rapid toggles
    // (en -> vi -> en) never race and E2E assertions observe the new locale immediately.
    setLocaleState(normalized);
    writeClientLocale(normalized);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('aevo:locale-changed', { detail: { locale: normalized } })
      );
    }

    if (normalized === 'vi' && !cachedViDict) {
      loadViDictionary()
        .then((dict) => {
          setViMessages(dict);
        })
        .catch(() => {});
    }
  }, []);

  const toggleLocale = useCallback(() => {
    setLocale(locale === 'en' ? 'vi' : 'en');
  }, [locale, setLocale]);

  const activeDict = useMemo(() => {
    if (locale === 'vi') {
      return viMessages || cachedViDict || (normalizedInit === 'vi' ? initialMessages : null) || enDictionary;
    }
    return enDictionary;
  }, [locale, viMessages, normalizedInit, initialMessages]);

  const t = useCallback(
    (key, params) => translateWithDict(activeDict, enDictionary, key, params),
    [activeDict]
  );

  const value = useMemo(
    () => ({
      locale,
      setLocale,
      toggleLocale,
      t,
      catName: (slugOrName) => localizeCategoryName(slugOrName, locale),
      catDesc: (slug, fallback) => localizeCategoryDescription(slug, fallback, locale),
      catSubtitle: (slug, fallback) => localizeCategorySubtitle(slug, fallback, locale),
    }),
    [locale, setLocale, toggleLocale, t]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    return {
      locale: DEFAULT_LOCALE,
      setLocale: () => {},
      toggleLocale: () => {},
      t: (key, params) => translateWithDict(enDictionary, enDictionary, key, params),
      catName: (slugOrName) => localizeCategoryName(slugOrName, DEFAULT_LOCALE),
      catDesc: (slug, fallback) => localizeCategoryDescription(slug, fallback, DEFAULT_LOCALE),
      catSubtitle: (slug, fallback) => localizeCategorySubtitle(slug, fallback, DEFAULT_LOCALE),
    };
  }
  return ctx;
}

export function translate(locale, key, params) {
  const lang = normalizeLocale(locale);
  const dict = lang === 'vi' && cachedViDict ? cachedViDict : enDictionary;
  return translateWithDict(dict, enDictionary, key, params);
}

export {
  SUPPORTED_LOCALES,
  DEFAULT_LOCALE,
  LOCALE_COOKIE_NAME,
  normalizeLocale,
  formatAevoTitle,
  localizeCategoryName,
  localizeCategoryDescription,
  localizeCategorySubtitle,
};
