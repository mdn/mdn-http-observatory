import { afterEach, describe, it, mock } from "node:test";

import axios, { AxiosError } from "axios";
import { assert } from "chai";

import { retrieveAndStoreTldList } from "../src/retrieve-tld-list.js";

describe("retrieveAndStoreTldList", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  it("rejects when the download fails", async () => {
    mock.method(axios, "get", async () => {
      throw new AxiosError("Request failed with status code 429");
    });

    /** @type {unknown} */
    let error;
    try {
      await retrieveAndStoreTldList();
    } catch (error_) {
      error = error_;
    }

    assert.instanceOf(error, Error);
    assert.include(
      /** @type {Error} */ (error).message,
      "Failed to download https://data.iana.org/TLD/tlds-alpha-by-domain.txt: Request failed with status code 429"
    );
  });
});
