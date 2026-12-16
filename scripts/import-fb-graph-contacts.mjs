import "dotenv/config";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import dotenv from "dotenv";
import { facebookProfileKey } from "../server/modules/contacts/contact-avatars.js";
import { contactFromOverride } from "../server/modules/contacts/contacts.js";
import { contactUpdateSchema } from "../server/modules/contacts/entry-schema.js";
import {
  canViewFacebookContactGraph,
  excludeNonPersonFacebookAccounts,
  facebookGraphContactDraft,
  unifiedGraphContactsKey,
} from "../server/modules/contacts/facebook-graph.js";
import { loadLockboxValue } from "../server/modules/runtime/lockbox.js";
import { productionRollsDatabase } from "./rolls-database.mjs";

const { values } = parseArgs({ options: { apply: { type: "boolean" }, "expected-new": { type: "string" } } });
if (values.apply && !/^\d+$/u.test(values["expected-new"] ?? "")) {
  throw new Error("После проверки плана укажите --apply --expected-new с числом новых карточек.");
}

dotenv.config({ path: ".env.local", override: false, quiet: true });
if (!process.env.PGPASSWORD && process.env.YC_LOCKBOX_SECRET_ID) {
  process.env.PGPASSWORD = await loadLockboxValue(
    process.env.YC_LOCKBOX_SECRET_ID, process.env.YC_LOCKBOX_SECRET_KEY || "postgresql_password",
  );
}

async function createPlan(client) {
  const { rows: accounts } = await client.query(
    "SELECT id FROM users WHERE account_type='personal' AND 'career'=ANY(enabled_spheres)",
  );
  const owners = accounts.filter(canViewFacebookContactGraph);
  if (owners.length !== 1) throw new Error("Владелец импортированной сети не совпадает с личным аккаунтом «Карьеры».");
  const [{ id: userId }] = owners;
  const { rows: graph } = await client.query(
    `SELECT node.node_key AS id, node.name, node.url,
            CASE WHEN media.id IS NOT NULL THEN '/api/media/' || media.id ELSE '' END AS "avatarUrl"
       FROM fb_graph_nodes AS node
       LEFT JOIN wish_images AS media ON media.user_id=$1
         AND to_jsonb(node)->>'photo_url' = '/api/media/' || media.id
         AND media.mime_type IN ('image/jpeg','image/png','image/webp')
      ORDER BY node.name, node.node_key`,
    [userId],
  );
  const { rows: meta } = await client.query(
    "SELECT key,value FROM fb_graph_meta WHERE key LIKE 'hidden:%' OR key LIKE 'contact:%' OR key=$1",
    [unifiedGraphContactsKey],
  );
  const { rows } = await client.query(
    "SELECT contact_id,links_json,deleted_at FROM contact_overrides WHERE user_id=$1",
    [userId],
  );
  const marker = meta.find(({ key }) => key === unifiedGraphContactsKey);
  if (marker && marker.value !== userId) throw new Error("Метка единой адресной книги принадлежит другому аккаунту.");
  const existingMappings = new Map(meta.filter(({ key }) => key.startsWith("contact:")).map(({ key, value }) => [key, value]));
  const exclusions = new Set(meta.filter(({ key }) => key.startsWith("hidden:")).map(({ key }) => key.slice("hidden:".length)));
  const { nodes } = excludeNonPersonFacebookAccounts({ nodes: graph, links: [] }, exclusions);
  if (!nodes.length) throw new Error("В проверенном импорте нет активных участников.");

  const contacts = rows.map(contactFromOverride);
  const contactsById = new Map(contacts.map(contact => [contact.id, contact]));
  const contactsByProfile = new Map();
  for (const contact of contacts) {
    const profiles = new Set(contact.links.map(link => facebookProfileKey(link?.url)).filter(Boolean));
    for (const profile of profiles) {
      if (!contactsByProfile.has(profile)) contactsByProfile.set(profile, []);
      contactsByProfile.get(profile).push(contact);
    }
  }

  const insert = [];
  const associations = [];
  let matched = 0;
  let deleted = 0;
  let avatars = 0;
  const seenProfiles = new Set();
  for (const node of nodes) {
    const profile = facebookProfileKey(node.url);
    if (!profile || seenProfiles.has(profile)) throw new Error("Импорт содержит неоднозначный профиль Facebook.");
    seenProfiles.add(profile);
    const key = `contact:${node.id}`;
    const currentId = existingMappings.get(key);
    const mapped = contactsById.get(currentId);
    const candidates = contactsByProfile.get(profile) || [];
    if (mapped?.deletedAt || (!mapped && candidates.length && candidates.every(contact => contact.deletedAt))) {
      deleted += 1;
      continue;
    }
    const active = candidates.filter(contact => !contact.deletedAt);
    if (!mapped && active.length > 1) throw new Error("В списке несколько карточек с одним профилем Facebook.");
    let id = mapped?.id ?? active[0]?.id;
    if (id) matched += 1;
    else {
      const fields = contactUpdateSchema.safeParse({
        ...facebookGraphContactDraft(node), avatarUrl: node.avatarUrl,
        company: "", role: "", category: "", status: "", notes: "",
      });
      if (!fields.success) throw new Error("Поля одного из новых контактов не проходят проверку.");
      id = randomUUID();
      insert.push({ id, name: fields.data.name, avatar: fields.data.avatarUrl, links: JSON.stringify(fields.data.links) });
      if (fields.data.avatarUrl) avatars += 1;
    }
    if (id !== currentId) associations.push({ key, value: id });
  }

  return {
    userId, insert, associations, marker,
    summary: {
      sourceNodes: graph.length,
      visiblePeople: nodes.length,
      activeCards: contacts.filter(contact => !contact.deletedAt).length,
      alreadyInContacts: matched,
      previouslyDeleted: deleted,
      newCards: insert.length,
      reusedPhotos: avatars,
      updatedAssociations: associations.length,
    },
  };
}

const db = await productionRollsDatabase();
try {
  const result = await db.transaction(async client => {
    if (values.apply) {
      await client.query("SET LOCAL lock_timeout='5s'");
      await client.query("LOCK TABLE contact_overrides, fb_graph_meta IN SHARE ROW EXCLUSIVE MODE");
      await client.query("LOCK TABLE fb_graph_nodes IN SHARE MODE");
    } else {
      await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    }
    const { userId, insert, associations, marker, summary } = await createPlan(client);
    if (!values.apply) return { mode: "dry-run", ...summary };
    if (insert.length !== Number(values["expected-new"])) {
      throw new Error(`План изменился: найдено ${insert.length} новых карточек. Повторите проверку.`);
    }

    if (insert.length) {
      const result = await client.query(
        `INSERT INTO contact_overrides (user_id,contact_id,name,avatar_url,links_json,source_order)
         SELECT $1,profile.id,profile.name,profile.avatar,profile.links,
                ordering.previous + row_number() OVER (ORDER BY profile.name, profile.id)
           FROM jsonb_to_recordset($2::jsonb) AS profile(id text,name text,avatar text,links text)
           CROSS JOIN (SELECT COALESCE(MAX(source_order),0) AS previous FROM contact_overrides WHERE user_id=$1) AS ordering`,
        [userId, JSON.stringify(insert)],
      );
      if (result.rowCount !== insert.length) throw new Error("Число добавленных карточек не совпало с планом.");
    }
    if (!marker) associations.push({ key: unifiedGraphContactsKey, value: userId });
    if (associations.length) {
      await client.query(
        `INSERT INTO fb_graph_meta (key,value)
         SELECT key,value FROM jsonb_to_recordset($1::jsonb) AS entry(key text,value text)
         ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`,
        [JSON.stringify(associations)],
      );
    }
    const { rows: [{ total }] } = await client.query(
      "SELECT count(*)::int AS total FROM contact_overrides WHERE user_id=$1 AND deleted_at IS NULL",
      [userId],
    );
    if (total !== summary.activeCards + insert.length) throw new Error("Итоговое число активных карточек не совпало с планом.");
    return { mode: "applied", ...summary, activeCardsAfter: total };
  });
  console.log(JSON.stringify(result));
} finally {
  await db.pool.end();
}
