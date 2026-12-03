import { afterEach, beforeEach, describe, it, mock } from "node:test";

import { AxiosError, AxiosHeaders, CanceledError } from "axios";
import { assert } from "chai";

import { withRetry } from "../src/retry.js";

/**
 * @param {number} status
 * @param {Record<string, string>} [headers]
 */
function httpError(status, headers = {}) {
  return new AxiosError(
    `Request failed with status code ${status}`,
    "ERR",
    undefined,
    undefined,
    {
      status,
      statusText: "",
      headers,
      config: { headers: new AxiosHeaders() },
      data: undefined,
    }
  );
}

const NOW = Date.UTC(2026, 0, 1);

describe("withRetry", () => {
  beforeEach(() => {
    mock.timers.enable({ apis: ["Date"], now: NOW });
  });

  afterEach(() => {
    mock.timers.reset();
  });

  const cases = [
    {
      name: "returns immediately on success",
      errors: [],
      expected: { result: "ok", calls: 1, sleeps: [] },
    },
    {
      name: "retries 429 with exponential backoff",
      errors: [httpError(429), httpError(429)],
      expected: { result: "ok", calls: 3, sleeps: [2000, 4000] },
    },
    {
      name: "retries 5xx",
      errors: [httpError(503)],
      expected: { result: "ok", calls: 2, sleeps: [2000] },
    },
    {
      name: "honors Retry-After",
      errors: [httpError(429, { "retry-after": "5" })],
      expected: { result: "ok", calls: 2, sleeps: [5000] },
    },
    {
      name: "honors Retry-After zero",
      errors: [httpError(429, { "retry-after": "0" })],
      expected: { result: "ok", calls: 2, sleeps: [0] },
    },
    {
      name: "uses exponential backoff for an empty Retry-After",
      errors: [httpError(429, { "retry-after": "" })],
      expected: { result: "ok", calls: 2, sleeps: [2000] },
    },
    {
      name: "honors Retry-After as an HTTP-date",
      errors: [
        httpError(429, { "retry-after": new Date(NOW + 5000).toUTCString() }),
      ],
      expected: { result: "ok", calls: 2, sleeps: [5000] },
    },
    {
      name: "ignores Retry-After with a past HTTP-date",
      errors: [
        httpError(429, { "retry-after": new Date(NOW - 5000).toUTCString() }),
      ],
      expected: { result: "ok", calls: 2, sleeps: [2000] },
    },
    {
      name: "ignores invalid Retry-After",
      errors: [httpError(429, { "retry-after": "soon" })],
      expected: { result: "ok", calls: 2, sleeps: [2000] },
    },
    {
      name: "caps Retry-After at 60 seconds",
      errors: [httpError(429, { "retry-after": "3600" })],
      expected: { result: "ok", calls: 2, sleeps: [60_000] },
    },
    {
      name: "caps Retry-After at a custom maximum",
      options: { maxDelaySeconds: 10 },
      errors: [httpError(429, { "retry-after": "30" })],
      expected: { result: "ok", calls: 2, sleeps: [10_000] },
    },
    {
      name: "retries network errors without a response",
      errors: [new AxiosError("socket hang up", "ECONNRESET")],
      expected: { result: "ok", calls: 2, sleeps: [2000] },
    },
    {
      name: "does not retry cancelled requests",
      errors: [new CanceledError()],
      expected: { error: "canceled", calls: 1, sleeps: [] },
    },
    {
      name: "does not retry 404",
      errors: [httpError(404)],
      expected: { error: 404, calls: 1, sleeps: [] },
    },
    {
      name: "does not retry non-HTTP errors",
      errors: [new Error("boom")],
      expected: { error: "boom", calls: 1, sleeps: [] },
    },
    {
      name: "gives up after the last attempt",
      errors: Array.from({ length: 6 }, () => httpError(429)),
      expected: {
        error: 429,
        calls: 6,
        sleeps: [2000, 4000, 8000, 16_000, 32_000],
      },
    },
  ];

  for (const { name, errors, expected, options } of cases) {
    it(name, async () => {
      const pending = [...errors];
      let calls = 0;
      /** @type {number[]} */
      const sleeps = [];
      const fn = async () => {
        calls++;
        const error = pending.shift();
        if (error) {
          throw error;
        }
        return "ok";
      };
      const sleep = async (/** @type {number} */ ms) => {
        sleeps.push(ms);
      };

      /** @type {unknown} */
      let result;
      /** @type {unknown} */
      let error;
      try {
        result = await withRetry(fn, { ...options, sleep });
      } catch (error_) {
        error = error_;
      }

      if ("error" in expected) {
        const actual =
          error instanceof AxiosError
            ? (error.response?.status ?? error.message)
            : /** @type {Error} */ (error).message;
        assert.equal(actual, expected.error);
      } else {
        assert.equal(result, expected.result);
      }
      assert.equal(calls, expected.calls);
      assert.deepEqual(sleeps, expected.sleeps);
    });
  }
});
