import { InvalidResponse, parseJson } from './validation.js';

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
 * Ask a provider once and return the body as JSON, or as text with { as: 'text' }. With
 * { as: 'session' } it returns { text, cookie }: the body and the cookies the provider set, ready
 * to send back in a Cookie header (Space-Track's login).
 * Messages name the host and path only, because a query can hold an API key.
 */
export async function httpGet(
  url,
  { as = 'json', method = 'GET', body, headers = {}, timeoutMs = 30_000 } = {},
) {
  const { origin, pathname } = new URL(url);
  const response = await fetch(url, {
    method,
    body,
    headers: { 'User-Agent': USER_AGENT, ...headers },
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
  if (as === 'session') {
    const cookie = response.headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; ');
    return { text, cookie };
  }
  return as === 'text' ? text : parseJson(text);
}

/** The source may not be asked now: it has had its requests for the hour, or the provider said so. */
export class RateLimited extends Error {
  constructor(message, until) {
    super(message);
    this.name = 'RateLimited';
    this.until = until;
  }
}

const HOUR = 3_600_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * get() with the rules of one source around it (SRS 5.10.2 and G.2): no more requests in any hour
 * than its limit, two more tries with longer waits after a timeout or a server error, and the
 * time each answer took. `meter` holds the moments of the earlier requests and collects the new.
 */
export function guarded(get, source, meter, delays = [2_000, 10_000]) {
  return async (url, options) => {
    for (let attempt = 0; ; attempt += 1) {
      const recent = [...meter.previous, ...meter.made].filter((at) => at > Date.now() - HOUR);
      if (recent.length >= source.rateLimitPerHour) {
        throw new RateLimited(
          `${source.name} has had its ${source.rateLimitPerHour} requests of this hour.`,
          new Date(Math.min(...recent) + HOUR),
        );
      }
      meter.made.push(Date.now());
      const started = performance.now();
      try {
        const answer = await get(url, options);
        meter.latenciesMs.push(Math.round(performance.now() - started));
        return answer;
      } catch (error) {
        if (error.status === 429) {
          const wait = (error.retryAfterSeconds ?? 3600) * 1000;
          throw new RateLimited(
            `${source.name} asked for fewer requests.`,
            new Date(Date.now() + wait),
          );
        }
        // A wrong answer comes back the same however often it is asked for.
        const passing =
          error instanceof HttpError ? error.status >= 500 : !(error instanceof InvalidResponse);
        if (!passing || attempt === delays.length) throw error;
        await sleep(delays[attempt]);
      }
    }
  };
}
