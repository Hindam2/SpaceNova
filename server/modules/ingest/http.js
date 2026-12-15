import { parseJson } from './validation.js';

/** Providers ask for a name they can contact about misuse; this one says what we are and nothing more. */
const USER_AGENT = 'SpaceNova/0.1 (student project)';

/** A provider answered with an error status. */
export class HttpError extends Error {
  constructor(message, status, retryAfterSeconds) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * Ask a provider once and return the body as JSON, or as text with { as: 'text' }.
 * Messages name the host and path only, because a query can hold an API key.
 */
export async function httpGet(url, { as = 'json', method = 'GET', body, timeoutMs = 30_000 } = {}) {
  const { origin, pathname } = new URL(url);
  const response = await fetch(url, {
    method,
    body,
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  if (!response.ok) {
    const retryAfter = Number(response.headers.get('retry-after')) || null;
    throw new HttpError(
      `${origin}${pathname} answered ${response.status}.`,
      response.status,
      retryAfter,
    );
  }
  return as === 'text' ? text : parseJson(text);
}
