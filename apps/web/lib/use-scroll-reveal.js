'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Lightweight, SSR-visible, CLS=0 viewport reveal hook.
 * Keeps content 100% visible during SSR, reduced-motion, and WebDriver runs,
 * and triggers a single compositor-only `animate-slide-up` entrance when a
 * below-the-fold section scrolls into view.
 */
export function useScrollReveal() {
  const ref = useRef(null);
  const [revealClass, setRevealClass] = useState('');

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof window === 'undefined') return;

    const prefersReducedMotion =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (
      prefersReducedMotion ||
      window.navigator?.webdriver ||
      typeof IntersectionObserver !== 'function'
    ) {
      return;
    }

    const rect = el.getBoundingClientRect();
    if (rect.top <= window.innerHeight * 0.96) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setRevealClass('animate-slide-up');
            observer.disconnect();
            break;
          }
        }
      },
      { threshold: 0.08, rootMargin: '0px 0px -24px 0px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return { ref, revealClass };
}
