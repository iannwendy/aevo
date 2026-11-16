'use client';

import { flushSync } from 'react-dom';

/**
 * Triggers a GPU-accelerated circular clip-path View Transition from the clicked
 * button coordinates when switching themes, falling back synchronously when
 * View Transitions are unavailable, reduced motion is preferred, or automated
 * browser drivers expect immediate synchronous DOM class updates.
 */
export function runThemeViewTransition(event, applyThemeFn) {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    applyThemeFn();
    return;
  }

  const prefersReducedMotion =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isAutomatedDriver = Boolean(window.navigator && window.navigator.webdriver);

  if (
    prefersReducedMotion ||
    isAutomatedDriver ||
    typeof document.startViewTransition !== 'function'
  ) {
    applyThemeFn();
    return;
  }

  const target = event?.currentTarget;
  const rect = target?.getBoundingClientRect?.();
  const x = rect ? rect.left + rect.width / 2 : window.innerWidth - 48;
  const y = rect ? rect.top + rect.height / 2 : 36;
  const endRadius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y)
  );

  try {
    const transition = document.startViewTransition(() => {
      flushSync(() => {
        applyThemeFn();
      });
    });

    transition.ready
      .then(() => {
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${Math.ceil(endRadius)}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 380,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            pseudoElement: '::view-transition-new(root)',
          }
        );
      })
      .catch(() => {});
  } catch {
    applyThemeFn();
  }
}
