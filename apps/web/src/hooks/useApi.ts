import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../api';

export interface ApiState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

/**
 * Tiny fetch-state hook: the console only needs "loading / data / error" plus a manual refresh,
 * so a hook beats a data library here (ADR-0011 keeps the bundle dependency-free).
 * Responses arriving after unmount or after a newer request are dropped.
 */
export function useApi<T>(path: string | null): ApiState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  useEffect(() => {
    let live = true;
    if (!path) {
      setData(null);
      setLoading(false);
      setError(null);
      return () => {
        live = false;
      };
    }
    setLoading(true);
    setError(null);

    api<T>(path)
      .then((result) => {
        if (live) setData(result);
      })
      .catch((cause: unknown) => {
        if (live) setError(errorMessage(cause, `Request to ${path} failed`));
      })
      .finally(() => {
        if (live) setLoading(false);
      });

    return () => {
      live = false;
    };
  }, [path, attempt]);

  return { data, loading, error, reload };
}
