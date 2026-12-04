import { afterEach, beforeEach, describe, it, mock } from "node:test";

import axios, { AxiosError } from "axios";
import { assert } from "chai";

import { retrieveAndStoreHsts } from "../src/retrieve-hsts.js";
import { retrieveAndStoreTldList } from "../src/retrieve-tld-list.js";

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
  beforeEach(() => {
    mock.method(axios, "get", async () => {
      throw new AxiosError("Request failed with status code 429");
    });
  });

  afterEach(() => {
    mock.restoreAll();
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
});
