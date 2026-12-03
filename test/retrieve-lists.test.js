import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { inspect } from "node:util";

import axios, { AxiosError } from "axios";
import { assert } from "chai";

import { retrieveAndStoreHsts } from "../src/retrieve-hsts.js";
import { retrieveAndStoreTldList } from "../src/retrieve-tld-list.js";

const TOKEN = "test-token";

/**
 * Reject like axios does, with the request config attached to the error.
 * @param {string} _url
 * @param {import("axios").AxiosRequestConfig} [config]
 * @returns {Promise<never>}
 */
async function failingGet(_url, config) {
  throw new AxiosError(
    "Request failed with status code 429",
    AxiosError.ERR_BAD_REQUEST,
    /** @type {import("axios").InternalAxiosRequestConfig} */ (config)
  );
}

/**
 * @param {() => Promise<void>} retrieve
 * @returns {Promise<unknown>} the rejection reason
 */
async function rejectionOf(retrieve) {
  try {
    await retrieve();
  } catch (error) {
    return error;
  }
  assert.fail("expected a rejection");
}

describe("list downloads", () => {
  /** @type {string | undefined} */
  let originalToken;

  beforeEach(() => {
    originalToken = process.env["GITHUB_TOKEN"];
    process.env["GITHUB_TOKEN"] = TOKEN;
    mock.method(axios, "get", failingGet);
  });

  afterEach(() => {
    mock.restoreAll();
    if (originalToken === undefined) {
      delete process.env["GITHUB_TOKEN"];
    } else {
      process.env["GITHUB_TOKEN"] = originalToken;
    }
  });

  const cases = [
    {
      name: "retrieveAndStoreHsts",
      retrieve: retrieveAndStoreHsts,
      url: "https://raw.githubusercontent.com/chromium/chromium/main/net/http/transport_security_state_static.json",
    },
    {
      name: "retrieveAndStoreTldList",
      retrieve: retrieveAndStoreTldList,
      url: "https://data.iana.org/TLD/tlds-alpha-by-domain.txt",
    },
  ];

  for (const { name, retrieve, url } of cases) {
    it(`${name} rejects when the download fails`, async () => {
      const error = await rejectionOf(retrieve);

      assert.instanceOf(error, Error);
      assert.include(
        /** @type {Error} */ (error).message,
        `Failed to download ${url}: Request failed with status code 429`
      );
    });
  }

  it("retrieveAndStoreHsts does not expose the token in the error", async () => {
    const error = await rejectionOf(retrieveAndStoreHsts);

    assert.notInclude(inspect(error, { depth: Infinity }), TOKEN);
  });
});
