import { execFileSync } from "node:child_process";
import { readFile, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { CONTACT_GRAPH_FORMAT, matchFacebookFriends, parseContactGraph, parseFacebookFriends } from "../shared/modules/contacts/contact-graph.js";
import { contactFromOverride } from "../server/modules/contacts/contacts.js";
import { productionRollsDatabase } from "./rolls-database.mjs";

const { values } = parseArgs({ options: {
  archive: { type: "string" },
  username: { type: "string" },
  output: { type: "string" },
  "visible-profiles": { type: "string", multiple: true },
} });
const visibleProfiles = values["visible-profiles"] || [];
if ((!values.archive && !visibleProfiles.length) || !values.username || !values.output) {
  throw new Error("Usage: [--archive FACEBOOK_ZIP_OR_FRIENDS_JSON] [--visible-profiles VERIFIED_PROFILE_KEY] --username OWNER --output NEW_PRIVATE_JSON");
}
if (!visibleProfiles.every(key => /^(?:id:\d+|slug:[a-z0-9_.]+)$/u.test(key))) throw new Error("Invalid verified Facebook profile key.");

async function readFriends(path) {
  const archivePath = resolve(path);
  const limit = 32 * 1024 * 1024;
  let data;
  if (archivePath.toLowerCase().endsWith(".zip")) {
    const options = { encoding: "utf8", maxBuffer: limit };
    const files = execFileSync("unzip", ["-Z1", archivePath], options).trim().split(/\r?\n/u);
    const matches = files.filter(path => !path.startsWith("-") && /(?:^|\/)(?:your_friends|friends)\.json$/iu.test(path) && /^[^*?\[\]\\]+$/u.test(path));
    if (matches.length !== 1) throw new Error(`Ожидался один JSON со списком друзей, найдено ${matches.length}. Укажите нужный JSON отдельным файлом.`);
    data = execFileSync("unzip", ["-p", archivePath, matches[0]], options);
  } else {
    if ((await stat(archivePath)).size > limit) throw new Error("JSON со списком друзей слишком велик.");
    data = await readFile(archivePath, "utf8");
  }
  return parseFacebookFriends(JSON.parse(data.replace(/^\uFEFF/u, "")));
}

const friends = values.archive ? await readFriends(values.archive) : [];
process.env.PG_POOL_SIZE = "1";
const db = await productionRollsDatabase();
try {
  const { ownerId, contacts } = await db.transaction(async client => {
    await client.query("SET TRANSACTION READ ONLY");
    const account = await client.query("SELECT id FROM users WHERE username=$1", [values.username]);
    if (account.rowCount !== 1) throw new Error("Нужен один существующий владелец контактов Rollapp.");
    const ownerId = account.rows[0].id;
    const { rows } = await client.query("SELECT contact_id,name,links_json FROM contact_overrides WHERE user_id=$1 AND deleted_at IS NULL", [ownerId]);
    return { ownerId, contacts: rows.map(contactFromOverride) };
  });
  const confirmation = matchFacebookFriends(friends, contacts, visibleProfiles);
  const graph = { format: CONTACT_GRAPH_FORMAT, version: 1, ownerId, contacts: confirmation.contacts };
  graph.contacts = parseContactGraph(graph, ownerId);
  await writeFile(resolve(values.output), `${JSON.stringify(graph, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  const { contacts: confirmed, ...summary } = confirmation;
  console.log(JSON.stringify({ archiveFriends: values.archive ? friends.length : null, rollappContacts: contacts.length, confirmed: confirmed.length, ...summary }));
} finally {
  await db.pool.end();
}
