import { setTimeout } from "node:timers/promises";

import axios from "axios";

/**
 * Parse a `Retry-After` value, either a delay in seconds or an HTTP-date.
 * @param {unknown} value
 * @returns {number} seconds to wait, `NaN` if absent or invalid
 */
function retryAfterSeconds(value) {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0 ? value : NaN;
  }
  if (typeof value !== "string") {
    return NaN;
  }

  const header = value.trim();
  if (!header) {
    return NaN;
  }
  if (/^\d+$/.test(header)) {
    return Number(header);
  }
  // Do not let malformed numeric values be interpreted as permissive dates.
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(header)) {
    return NaN;
  }

  const date = Date.parse(header);
  return Number.isNaN(date)
    ? NaN
    : Math.ceil((date - Date.now()) / 1000);
}

/**
 * Call `fn`, retrying on HTTP 429 and 5xx responses and on network errors
 * without a response (e.g. `ECONNRESET`, timeouts).
 * Waits for `Retry-After` if present, otherwise backs off exponentially.
 * @template T
 * @param {() => Promise<T>} fn
 * @param {object} [options]
 * @param {number} [options.attempts]
 * @param {number} [options.maxDelaySeconds]
 * @param {(ms: number) => Promise<unknown>} [options.sleep]
 * @returns {Promise<T>}
 */
export async function withRetry(
  fn,
  { attempts = 6, maxDelaySeconds = 60, sleep = setTimeout } = {}
) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      const isAxios = axios.isAxiosError(error);
      const response = isAxios ? error.response : undefined;
      const status = response?.status ?? 0;
      const retryable = response
        ? status === 429 || status >= 500
        : isAxios && !axios.isCancel(error);
      if (attempt >= attempts || !retryable) {
        throw error;
      }
      const retryAfter = retryAfterSeconds(response?.headers["retry-after"]);
      const seconds = Math.min(
        retryAfter >= 0 ? retryAfter : 2 ** attempt,
        maxDelaySeconds
      );
      console.warn(
        `Request failed with ${status || (isAxios && error.code)}, retrying in ${seconds}s (attempt ${attempt + 1}/${attempts})`
      );
      await sleep(seconds * 1000);
    }
  }
}
