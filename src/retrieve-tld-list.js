import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import axios from "axios";

const TLD_LIST_URL = new URL(
  "https://data.iana.org/TLD/tlds-alpha-by-domain.txt"
);

const dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Download the IANA-maintained public suffix list. Rejects if the download or write fails.
 */
export async function retrieveAndStoreTldList() {
  const r = await axios.get(TLD_LIST_URL.href).catch((error) => {
    throw new Error(
      `Failed to download ${TLD_LIST_URL.href}: ${error.message}`
    );
  });
  const data = cleanData(r.data);
  const filePath = path.join(dirname, "..", "conf", "tld-list.json");
  await writeFile(filePath, data);
  console.log(`File written to ${filePath}`);
}

/**
 *
 * @param {string} data
 * @returns {string}
 */
function cleanData(data) {
  const ret = data
    .replaceAll(/#.*$/gm, "")
    .split("\n")
    .filter((line) => !line.startsWith("#"))
    .filter((line) => line.trim() !== "")
    .map((line) => line.trim().toLowerCase());
  return JSON.stringify(ret);
}

// Execute when run directly
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  retrieveAndStoreTldList().catch((error) => {
    console.error("Error updating TLD list:", error);
    process.exitCode = 1;
  });
}
