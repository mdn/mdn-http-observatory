import {
  createPool,
  refreshMaterializedViews,
} from "../database/repository.js";
import { retrieveAndStoreHsts } from "../retrieve-hsts.js";
import { retrieveAndStoreTldList } from "../retrieve-tld-list.js";

console.log("Starting MV refresh.");
const pool = createPool();
await refreshMaterializedViews(pool);
console.log("Successfully refreshed materialized views.");

const updates = [
  { name: "TLD list", update: retrieveAndStoreTldList },
  { name: "HSTS data", update: retrieveAndStoreHsts },
];
// Handle each failure separately, so it does not skip the other update.
await Promise.all(
  updates.map(async ({ name, update }) => {
    try {
      await update();
      console.log(`Successfully updated ${name}.`);
    } catch (error) {
      console.error(`Error updating ${name}:`, error);
      process.exitCode = 1;
    }
  })
);
