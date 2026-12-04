import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import axios from "axios";

import { withRetry } from "./retry.js";

/** Tried in order; `raw.githubusercontent.com` is rate-limited on CI runners. */
const HSTS_SOURCES = [
  {
    url: "https://raw.githubusercontent.com/chromium/chromium/main/net/http/transport_security_state_static.json",
    decode: (/** @type {string} */ body) => body,
  },
  {
    url: "https://chromium.googlesource.com/chromium/src/+/main/net/http/transport_security_state_static.json?format=TEXT",
    decode: (/** @type {string} */ body) =>
      Buffer.from(body, "base64").toString("utf8"),
  },
];

const SCANNER_PINNED_DOMAINS = new Set([
  "accounts.firefox.com",
  "addons.mozilla.org",
  "aus4.mozilla.org",
  "aus5.mozilla.org",
  "cdn.mozilla.org",
  "services.mozilla.com",
]);

const dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 *
 * @typedef {object} RawData
 * @property {RawEntry[]} entries
 * @typedef {object} RawEntry
 * @property {string} name
 * @property {string} policy
 * @property {string} mode
 * @property {string} [include_subdomains]
 * @property {string} [include_subdomains_for_pinning]
 * @typedef {object} HstsEntry
 * @property {boolean} includeSubDomains
 * @property {boolean} includeSubDomainsForPinning
 * @property {string} mode
 * @property {boolean} pinned
 * @typedef {{ [key: string]: HstsEntry }} HstsMap
 */

/**
 * Fetch and parse the list from the first source that yields a valid one,
 * retrying 429/5xx and network errors briefly.
 * @param {object} [options]
 * @param {(ms: number) => Promise<unknown>} [options.sleep]
 * @returns {Promise<RawData>}
 */
export async function fetchHsts({ sleep } = {}) {
  /** @type {unknown} */
  let lastError;
  for (const { url, decode } of HSTS_SOURCES) {
    try {
      const r = await withRetry(
        () => axios.get(url, { responseType: "text", timeout: 60_000 }),
        { attempts: 3, maxDelaySeconds: 10, sleep }
      );
      /** @type {RawData} */
      const rawData = JSON.parse(removeJsonComments(decode(r.data)));
      if (!Array.isArray(rawData.entries)) {
        throw new TypeError("Response has no `entries` array");
      }
      return rawData;
    } catch (error) {
      console.warn(
        `Failed to download ${new URL(url).host}:`,
        error instanceof Error ? error.message : error
      );
      lastError = error;
    }
  }
  throw new Error(
    `Failed to download the HSTS preload list: ${
      lastError instanceof Error ? lastError.message : lastError
    }`
  );
}

/**
 * Download the Google HSTS preload list. Rejects if the download or write fails.
 */
export async function retrieveAndStoreHsts() {
  const rawData = await fetchHsts();

  const hstsMap = rawData.entries.reduce((acc, entry) => {
    const domain = entry.name.trim().toLowerCase();
    acc[domain] = {
      includeSubDomains: !!entry.include_subdomains,
      includeSubDomainsForPinning:
        !!entry.include_subdomains || !!entry.include_subdomains_for_pinning,
      mode: entry.mode,
      // Add in the manually pinned domains
      pinned: SCANNER_PINNED_DOMAINS.has(domain),
    };
    return acc;
  }, /** @type {HstsMap} */ ({}));

  const filePath = path.join(dirname, "..", "conf", "hsts-preload.json");
  await writeFile(filePath, JSON.stringify(hstsMap, null, 2));
  console.log(`File written to ${filePath}`);
}

/**
 *
 * @param {string} jsonString
 * @returns {string}
 */
function removeJsonComments(jsonString) {
  return jsonString.replaceAll(/\/\/.*$/gm, "");
}

// Execute when run directly
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  retrieveAndStoreHsts().catch((error) => {
    console.error("Error updating HSTS data:", error);
    process.exitCode = 1;
  });
}
