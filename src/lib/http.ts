/**
 * Fetch with a per-attempt timeout and bounded retries with exponential
 * backoff. Transient network failures need not fail the whole data download.
 */

export interface RetryOptions {
  /** Number of retries after the first attempt (default 3 → up to 4 tries). */
  retries?: number;
  /** Per-attempt timeout in ms (default 30s; 0 disables the timeout). */
  timeoutMs?: number;
  /** Base backoff in ms; doubles each attempt (default 500). */
  baseDelayMs?: number;
  /** Cap on a single backoff wait (default 8s). */
  maxDelayMs?: number;
  /** Injectable fetch, for tests. Defaults to global fetch. */
  fetchImpl?: typeof fetch;
  /** Called before each retry with the attempt index and the reason. */
  onRetry?: (attempt: number, reason: string) => void;
}

/** Retry on rate-limiting and server errors; client errors are caller bugs. */
export function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/** Exponential backoff: base * 2^attempt, capped at maxDelayMs. */
export function retryDelayMs(
  attempt: number,
  baseDelayMs = 500,
  maxDelayMs = 8000,
): number {
  return Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
}

function delay(ms: number, signal?: AbortSignal | null): Promise<void> {
  signal?.throwIfAborted();
  if (ms <= 0) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

class RedirectError extends Error {
  constructor(input: string | URL, response: Response) {
    const source = URL.parse(response.url || input);
    const endpoint = source
      ? `${source.origin}${source.pathname}`
      : "unavailable";
    const location = response.headers.get("location");
    const origin = location
      ? URL.parse(location, source ?? undefined)?.origin
      : undefined;
    const destination = origin && origin !== "null" ? origin : "unavailable";
    super(
      `Request to ${endpoint} redirected (${response.status}); destination origin: ${destination}`,
    );
  }
}

type TextResponse =
  | { ok: true; body: string }
  | { ok: false; status: number; statusText: string };

/**
 * Fetch and read the successful response as text within one retry attempt.
 * Reject redirects without following or retrying them. Return other statuses
 * without reading their bodies. Decode and validate the text after this call
 * so a bad payload does not trigger another request.
 */
export async function fetchWithRetry(
  input: string | URL,
  init: RequestInit = {},
  options: RetryOptions = {},
): Promise<TextResponse> {
  const {
    retries = 3,
    timeoutMs = 30_000,
    baseDelayMs = 500,
    maxDelayMs = 8000,
    fetchImpl = fetch,
    onRetry,
  } = options;

  for (let attempt = 0; ; attempt++) {
    init.signal?.throwIfAborted();
    let retryReason: string;
    try {
      const timeout = timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : null;
      const signal =
        timeout && init.signal
          ? AbortSignal.any([init.signal, timeout])
          : (timeout ?? init.signal);
      const response = await fetchImpl(input, {
        ...init,
        redirect: "manual",
        signal,
      });

      if (response.ok) {
        const body = await response.text();
        signal?.throwIfAborted();
        return { ok: true, body };
      }

      await response.body?.cancel().catch(() => {});
      init.signal?.throwIfAborted();
      const { status, statusText } = response;
      if (status >= 300 && status < 400) {
        throw new RedirectError(input, response);
      }
      if (!isRetryableStatus(status) || attempt >= retries) {
        return { ok: false, status, statusText };
      }
      retryReason = `status ${status}`;
    } catch (error) {
      init.signal?.throwIfAborted();
      if (error instanceof RedirectError || attempt >= retries) throw error;
      retryReason = reason(error);
    }
    onRetry?.(attempt, retryReason);
    await delay(retryDelayMs(attempt, baseDelayMs, maxDelayMs), init.signal);
  }
}
