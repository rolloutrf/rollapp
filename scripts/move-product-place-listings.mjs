import "dotenv/config";
import dotenv from "dotenv";
import { productionRollsDatabase } from "./rolls-database.mjs";
import { readPlaceListingSpacePlan } from "./place-listing-space-plan.mjs";

const args = process.argv.slice(2);
if (args.some(arg => arg !== "--apply" && arg !== "--food")) {
  throw new Error("Use node scripts/move-product-place-listings.mjs [--food] [--apply]");
}
const apply = args.includes("--apply");
const food = args.includes("--food");
dotenv.config({ path: ".env.local", override: false, quiet: true });
process.env.PG_POOL_SIZE = "1";

const { policy, candidates, foodSlugs } = await readPlaceListingSpacePlan();
const sourceSpace = food ? policy.targetSpace : policy.sourceSpace;
const targetSpace = food ? "food" : policy.targetSpace;
const slugs = candidates.map(place => place.slug).filter(slug => foodSlugs.has(slug) === food);

async function inspect(client) {
  const { rows } = await client.query(`SELECT p.id,p.slug,p.name,p.space,
    (SELECT COUNT(*)::int FROM place_waitlist w WHERE w.place_id=p.id) AS wait_count
    FROM place_listings p WHERE p.slug=ANY($1::text[]) ORDER BY p.slug,p.space`, [slugs]);
  const bySlug = new Map();
  for (const row of rows) bySlug.set(row.slug, [...(bySlug.get(row.slug) || []), row]);
  const missing = slugs.filter(slug => !bySlug.has(slug));
  const duplicates = [...bySlug].filter(([, entries]) => entries.length !== 1).map(([slug]) => slug);
  const unexpected = rows.filter(row => ![sourceSpace, targetSpace].includes(row.space));
  if (missing.length || duplicates.length || unexpected.length) {
    throw new Error(`Unsafe place-space state: missing=${missing.join(",") || "none"}; duplicates=${duplicates.join(",") || "none"}; unexpected=${unexpected.map(row => `${row.slug}:${row.space}`).join(",") || "none"}`);
  }
  return {
    rows,
    sourceCount: rows.filter(row => row.space === sourceSpace).length,
    targetCount: rows.filter(row => row.space === targetSpace).length,
    waitCount: rows.reduce((sum, row) => sum + Number(row.wait_count || 0), 0),
  };
}

const db = await productionRollsDatabase();
try {
  console.log("Verified production target:", db.target);
  const before = await db.transaction(async client => {
    await client.query("SET TRANSACTION READ ONLY");
    return inspect(client);
  });
  console.log(`Reviewed catalog places: ${slugs.length}; source ${sourceSpace}: ${before.sourceCount}; target ${targetSpace}: ${before.targetCount}; waitlist rows: ${before.waitCount}.`);
  if (!apply) {
    console.log("READ ONLY dry-run. --apply atomically changes only place_listings.space and preserves IDs, details and place_waitlist rows.");
  } else {
    const result = await db.transaction(async client => {
      await client.query("SET LOCAL lock_timeout='3s'");
      const locked = await client.query("SELECT id FROM place_listings WHERE slug=ANY($1::text[]) FOR UPDATE", [slugs]);
      if (locked.rowCount !== slugs.length) throw new Error(`Expected to lock ${slugs.length} place rows, locked ${locked.rowCount}`);
      const current = await inspect(client);
      const updated = await client.query(`UPDATE place_listings SET space=$2
        WHERE space=$1 AND slug=ANY($3::text[]) RETURNING id,slug`, [sourceSpace, targetSpace, slugs]);
      if (updated.rowCount !== current.sourceCount) throw new Error(`Expected to move ${current.sourceCount} rows, moved ${updated.rowCount}`);
      const after = await inspect(client);
      if (after.sourceCount !== 0 || after.targetCount !== slugs.length || after.waitCount !== current.waitCount) {
        throw new Error(`Post-move verification failed: source=${after.sourceCount}, target=${after.targetCount}, waitlist=${after.waitCount}`);
      }
      return { moved: updated.rowCount, after };
    });
    console.log(`Moved ${result.moved} place listings to ${targetSpace}. IDs and ${result.after.waitCount} waitlist rows were preserved.`);
  }
} finally {
  await db.pool.end();
}
