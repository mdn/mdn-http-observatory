import { afterEach, describe, it, mock } from "node:test";

import axios, { AxiosError, AxiosHeaders } from "axios";
import { assert } from "chai";

import { fetchHsts } from "../src/retrieve-hsts.js";

const RAW_URL = "raw.githubusercontent.com";
const GITILES_URL = "chromium.googlesource.com";

const LIST = '{\n  // comment\n  "entries": [{ "name": "example.com" }]\n}';
const LIST_BASE64 = Buffer.from(LIST).toString("base64");

/** @param {number} status */
function httpError(status) {
  return new AxiosError("failed", "ERR", undefined, undefined, {
    status,
    statusText: "",
    headers: {},
    config: { headers: new AxiosHeaders() },
    data: undefined,
  });
}

/**
 * Stub `axios.get` with a handler per host, recording the hosts requested.
 * @param {Record<string, () => string>} handlers
 */
function stubAxios(handlers) {
  /** @type {string[]} */
  const hosts = [];
  mock.method(axios, "get", async (/** @type {string} */ url) => {
    const host = new URL(url).host;
    hosts.push(host);
    return { data: handlers[host]?.() };
  });
  return hosts;
}

const sleep = async () => {};

describe("fetchHsts", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  const cases = [
    {
      name: "uses raw when it succeeds",
      handlers: {
        [RAW_URL]: () => LIST,
        [GITILES_URL]: () => assert.fail("must not be requested"),
      },
      expectedHosts: [RAW_URL],
    },
    {
      name: "retries raw before falling back on 429",
      handlers: {
        [RAW_URL]: () => {
          throw httpError(429);
        },
        [GITILES_URL]: () => LIST_BASE64,
      },
      expectedHosts: [RAW_URL, RAW_URL, RAW_URL, GITILES_URL],
    },
    {
      name: "falls back when raw returns an HTML page",
      handlers: {
        [RAW_URL]: () => "<!DOCTYPE html><html></html>",
        [GITILES_URL]: () => LIST_BASE64,
      },
      expectedHosts: [RAW_URL, GITILES_URL],
    },
    {
      name: "falls back when raw returns JSON without entries",
      handlers: {
        [RAW_URL]: () => "{}",
        [GITILES_URL]: () => LIST_BASE64,
      },
      expectedHosts: [RAW_URL, GITILES_URL],
    },
  ];

  for (const { name, handlers, expectedHosts } of cases) {
    it(name, async () => {
      const hosts = stubAxios(handlers);
      const data = await fetchHsts({ sleep });
      assert.deepEqual(
        data.entries.map((entry) => entry.name),
        ["example.com"]
      );
      assert.deepEqual(hosts, expectedHosts);
    });
  }

  it("rejects with the last error message when all sources fail", async () => {
    const hosts = stubAxios({
      [RAW_URL]: () => {
        throw httpError(429);
      },
      [GITILES_URL]: () => {
        throw httpError(503);
      },
    });
    /** @type {unknown} */
    let error;
    try {
      await fetchHsts({ sleep });
    } catch (error_) {
      error = error_;
    }
    assert.instanceOf(error, Error);
    assert.equal(
      /** @type {Error} */ (error).message,
      "Failed to download the HSTS preload list: failed"
    );
    assert.isUndefined(/** @type {Error} */ (error).cause);
    assert.deepEqual(hosts, [
      RAW_URL,
      RAW_URL,
      RAW_URL,
      GITILES_URL,
      GITILES_URL,
      GITILES_URL,
    ]);
  });
});
