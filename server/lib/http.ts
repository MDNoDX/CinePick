export class UpstreamError extends Error {
  public readonly status: number;
  public readonly provider: string;
  public readonly retryable: boolean;

  constructor(provider: string, status: number, message: string, retryable = false) {
    super(message);
    this.provider = provider;
    this.status = status;
    this.retryable = retryable;
  }
}

export function maskSecret(value: string | undefined | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  // Public health output: reveal only enough to tell keys apart, never a usable prefix.
  if (trimmed.length <= 12) return '••••';
  return `••••${trimmed.slice(-2)}`;
}

export function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  // Strip anything resembling an API key or bearer token
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/api_key=[^&\s]+/gi, 'api_key=[REDACTED]')
    .replace(/apikey=[^&\s]+/gi, 'apikey=[REDACTED]')
    .replace(/AIza[0-9A-Za-z\-_]{10,}/g, '[REDACTED_KEY]')
    .slice(0, 260);
}

export async function fetchJsonWithRetry<T>(
  provider: string,
  url: string,
  init: RequestInit = {},
  options?: { timeoutMs?: number; retries?: number }
): Promise<T> {
  const timeoutMs = options?.timeoutMs ?? 9000;
  const maxRetries = options?.retries ?? 2;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (response.status === 429) {
        const retryAfter = Number(response.headers.get('retry-after') || '1');
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, Math.min(retryAfter * 1000, 4000) * (attempt + 1)));
          continue;
        }
        throw new UpstreamError(provider, 429, `${provider} so'rov limiti tugadi (429). Birozdan keyin urinib ko'ring.`, true);
      }

      if (response.status >= 500 && attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt)));
        continue;
      }

      if (!response.ok) {
        let msg = `${provider} javob bermadi (${response.status})`;
        if (response.status === 401 || response.status === 403) {
          msg = `${provider} API kaliti noto'g'ri yoki ruxsat etilmagan (${response.status}).`;
        }
        throw new UpstreamError(provider, response.status, msg, response.status >= 500);
      }

      return (await response.json()) as T;
    } catch (err) {
      lastError = err;
      if (err instanceof UpstreamError && !err.retryable) {
        throw err;
      }
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 350 * Math.pow(2, attempt)));
        continue;
      }
    }
  }

  if (lastError instanceof UpstreamError) {
    throw lastError;
  }
  throw new UpstreamError(
    provider,
    503,
    `${provider} bilan aloqa o'rnatib bo'lmadi: ${sanitizeErrorMessage(lastError)}`,
    true
  );
}

/** decodeURIComponent that never throws (malformed % sequences return the input). */
export function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
