import { useCallback, useState } from 'react';

/**
 * A string preference that survives reloads (`localStorage`) without becoming a dependency.
 * Storage can be unavailable (private mode, quota, disabled cookies), and a console preference is
 * never worth an exception: the value then lives in memory for the session only. Reading is
 * validated against `allowed`, so a hand-edited or stale value falls back instead of rendering an
 * unknown view.
 */
export function usePersistentState<T extends string>(
  key: string,
  fallback: T,
  allowed: readonly T[],
): [T, (next: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = window.localStorage.getItem(key);
      return allowed.includes(raw as T) ? (raw as T) : fallback;
    } catch {
      return fallback;
    }
  });

  const update = useCallback(
    (next: T) => {
      setValue(next);
      try {
        window.localStorage.setItem(key, next);
      } catch {
        // Storage is best-effort; the in-memory value still drives the UI.
      }
    },
    [key],
  );

  return [value, update];
}
