import "dotenv/config";
import dotenv from "dotenv";
import { productionRollsDatabase } from "./rolls-database.mjs";
import {
  parseScoutPlacesHtml,
  planScoutPlaceImport,
  SCOUT_PLACES_URL,
  selectScoutCoffeePlaces,
} from "./scout-place-import.mjs";

const args = process.argv.slice(2);
if (args.some(argument => argument !== "--apply")) throw new Error("Use node scripts/import-scout-coffee-shops.mjs [--apply]");
const apply = args.includes("--apply");

dotenv.config({ path: ".env.local", override: false, quiet: true });
process.env.PG_POOL_SIZE = "1";

const response = await fetch(SCOUT_PLACES_URL, {
  headers: { "user-agent": "Rollapp Scout catalog import/1.0 (+https://rollapp.ru)" },
  signal: AbortSignal.timeout(30_000),
});
if (!response.ok) throw new Error(`The Scouts returned HTTP ${response.status}.`);
const records = selectScoutCoffeePlaces(parseScoutPlacesHtml(await response.text()));
if (records.length < 200) throw new Error(`The Scouts selection is unexpectedly small (${records.length}); refusing to continue.`);

const db = await productionRollsDatabase();
try {
  console.log("Verified production target:", db.target);
  const readExisting = async client => (await client.query(
    "SELECT id,space,slug,name,category,category_label,subcategory,description,addresses,links,source FROM place_listings ORDER BY id",
  )).rows;

  const existing = await db.transaction(async client => {
    await client.query("SET TRANSACTION READ ONLY");
    return readExisting(client);
  });
  const dryRun = planScoutPlaceImport({ records, existing });
  console.log(`The Scouts: ${dryRun.records} coffee-shop records, ${dryRun.groups} brand cards.`);
  console.log(`Plan: ${dryRun.additions.length} inserts, ${dryRun.updates.length} existing place updates; matches ${JSON.stringify(dryRun.matchReasons)}.`);
  const reviewedMatches = dryRun.matches.filter(match => match.reason !== "scout-id");
  if (reviewedMatches.length) console.log("Matched existing cards:", reviewedMatches);
  if (dryRun.ambiguities.length) console.log("Ambiguous names kept as separate new cards:", dryRun.ambiguities);
  console.log("New cards sample:", dryRun.additions.slice(0, 12).map(place => `${place.name} — ${place.addresses.join("; ")}`));

  if (!apply) {
    console.log("READ ONLY dry-run. Use --apply only after reviewing this exact production plan. place_waitlist and products are untouched.");
  } else {
    const applied = await db.transaction(async client => {
      const locked = (await client.query(
        "SELECT id,space,slug,name,category,category_label,subcategory,description,addresses,links,source FROM place_listings ORDER BY id FOR UPDATE",
      )).rows;
      const plan = planScoutPlaceImport({ records, existing: locked });
      if (plan.additions.length !== dryRun.additions.length || plan.updates.length !== dryRun.updates.length) {
        throw new Error("Production catalog changed after dry-run; run the import again and review the new plan.");
      }
      for (const place of plan.updates) {
        const result = await client.query(
          "UPDATE place_listings SET description=$2,addresses=$3::jsonb,links=$4::jsonb WHERE id=$1",
          [place.id, place.description, JSON.stringify(place.addresses), JSON.stringify(place.links)],
        );
        if (result.rowCount !== 1) throw new Error(`Expected one update for ${place.id}, got ${result.rowCount}.`);
      }
      for (const place of plan.additions) {
        await client.query(
          `INSERT INTO place_listings
            (id,space,slug,name,category,category_label,subcategory,description,addresses,links,source)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11)`,
          [place.id, place.space, place.slug, place.name, place.category, place.category_label, place.subcategory,
            place.description, JSON.stringify(place.addresses), JSON.stringify(place.links), place.source],
        );
      }
      return plan;
    });
    console.log(`Applied ${applied.additions.length} inserts and ${applied.updates.length} updates atomically. No waitlist or product rows were changed.`);
  }
} finally {
  await db.pool.end();
}
