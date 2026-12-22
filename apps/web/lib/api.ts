// REST calls from the browser (API.md §2): same origin, JSON in and out, the error envelope
// turned into a value the UI can branch on. Never throws for an HTTP error; a network failure
// comes back as `{ ok: false, status: 0, code: 'NETWORK' }`.

export interface ApiError {
  ok: false;
  status: number;
  /** A code from API §6, or `NETWORK` when the request never got an answer. */
  code: string;
  message: string;
  details: Record<string, unknown>;
  /** Seconds, from `Retry-After` on a 429. */
  retryAfter: number | null;
}

export type ApiResult<T> = { ok: true; status: number; data: T } | ApiError;

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  token?: string | null;
  signal?: AbortSignal;
  fetch?: typeof fetch;
}

export async function api<T>(path: string, opts: ApiOptions = {}): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  let res: Response;
  try {
    const init: RequestInit = { method: opts.method ?? 'GET', headers };
    if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
    if (opts.signal) init.signal = opts.signal;
    res = await (opts.fetch ?? globalThis.fetch)(path, init);
  } catch {
    return {
      ok: false,
      status: 0,
      code: 'NETWORK',
      message: "Can't reach the server.",
      details: {},
      retryAfter: null,
    };
  }
  const json: unknown = res.status === 204 ? null : await res.json().catch(() => null);
  if (res.ok) return { ok: true, status: res.status, data: json as T };
  const error = (json as { error?: Partial<ApiError> } | null)?.error ?? {};
  const header = Number(res.headers.get('retry-after'));
  return {
    ok: false,
    status: res.status,
    code: typeof error.code === 'string' ? error.code : 'INTERNAL',
    message: typeof error.message === 'string' ? error.message : 'Something went wrong.',
    details: (error.details as Record<string, unknown> | undefined) ?? {},
    retryAfter: Number.isFinite(header) && header > 0 ? header : null,
  };
}
