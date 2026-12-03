import { useEffect } from 'react';

/**
 * Progressive enhancement for long marketing pages: elements marked `data-reveal` fade and rise
 * the first time they enter the viewport. No-ops (content visible) without IntersectionObserver
 * or when the visitor prefers reduced motion.
 */
export function useScrollReveal(selector = '[data-reveal]'): void {
  useEffect(() => {
    const elements = Array.from(document.querySelectorAll<HTMLElement>(selector));
    if (elements.length === 0) return;

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    if (reduced || !('IntersectionObserver' in window)) {
      for (const element of elements) element.dataset.revealed = 'true';
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          (entry.target as HTMLElement).dataset.revealed = 'true';
          observer.unobserve(entry.target);
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
    );

    for (const element of elements) observer.observe(element);
    return () => observer.disconnect();
  }, [selector]);
}
