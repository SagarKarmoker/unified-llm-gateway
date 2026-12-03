export interface ApiError {
  code: string;
  message: string;
  status: number;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    credentials: 'include',
    ...init,
    headers: {
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });

  const text = await response.text();
  const body = text ? JSON.parse(text) : undefined;

  if (!response.ok) {
    const error: ApiError = {
      status: response.status,
      code: body?.error?.code ?? 'unknown',
      message: body?.error?.message ?? body?.message ?? response.statusText,
    };
    throw error;
  }
  return body as T;
}

export const money = (usd: string | number): string =>
  `$${Number(usd).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 6 })}`;

export const microToUsd = (micro: string): string => (Number(micro) / 1_000_000).toFixed(6);

/** API errors carry a message; anything else (offline, parse failure) gets the caller's fallback. */
export function errorMessage(cause: unknown, fallback: string): string {
  const message = (cause as { message?: unknown } | null)?.message;
  return typeof message === 'string' && message.length > 0 ? message : fallback;
}

export const timestamp = (value: string | null): string =>
  value ? new Date(value).toLocaleString() : '—';
