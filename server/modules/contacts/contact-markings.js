import { CONTACT_MARKING_LABELS } from "../../../shared/modules/contacts/contact-marking.js";

export const originalGraphContactsKey = "contact-cohort:original";
export const contactMarkingPrefix = "contact-marking:";

export function contactMarkingsFromMeta(rows) {
  const cohort = rows.find(({ key }) => key === originalGraphContactsKey);
  const original = new Set(cohort ? JSON.parse(cohort.value) : []);
  const overrides = new Map();
  for (const { key, value } of rows) {
    if (!key.startsWith(contactMarkingPrefix)) continue;
    if (value === "none" || Object.hasOwn(CONTACT_MARKING_LABELS, value)) {
      overrides.set(key.slice(contactMarkingPrefix.length), value === "none" ? null : value);
    }
  }
  return {
    original,
    get(id) {
      return overrides.has(id) ? overrides.get(id) : original.has(id) ? "gold" : null;
    },
  };
}

// The caller must have verified access to the imported address book.
export async function readContactMarkings(query) {
  const { rows: [table] } = await query("SELECT to_regclass('fb_graph_meta') AS meta");
  if (!table?.meta) return null;
  const { rows } = await query(
    "SELECT key,value FROM fb_graph_meta WHERE key=$1 OR key LIKE $2",
    [originalGraphContactsKey, contactMarkingPrefix + "%"],
  );
  return contactMarkingsFromMeta(rows);
}

export function saveContactMarking(client, contactId, marking) {
  return client.query(
    "INSERT INTO fb_graph_meta (key,value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value",
    [contactMarkingPrefix + contactId, marking ?? "none"],
  );
}
