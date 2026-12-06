// Resolves profile photos for fb_graph nodes matched to app contacts, using
// the contact's social links (Facebook, VK, Telegram). Pure Node (global
// fetch); DB access goes through `ssh rollapp-production docker exec psql`,
// so no DB password is needed. Adaptive: networks that fail a fast preflight
// are skipped for the whole run.
//
// Usage: node fb-graph-resolve-photos.mjs [--dry-run]
// Resumable: nodes that already have photo_url are skipped on every start.
import { spawnSync } from "node:child_process";

const DRY_RUN = process.argv.includes("--dry-run");

function psql(sql) {
  const remote = "sudo -n -u postgres psql -d rollapp -tAX -c '" + sql.replace(/'/g, "'\\''") + "'";
  const r = spawnSync(
    "ssh",
    ["-o", "BatchMode=yes", "-o", "ConnectTimeout=12", "rollapp-production", remote],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 120000 },
  );
  if (r.status !== 0) throw new Error(`psql failed: ${(r.stderr || "").slice(0, 300)}`);
  return r.stdout;
}

const norm = (u) => {
  try {
    const url = new URL(u);
    if (!/(^|\.)facebook\.com$/i.test(url.hostname)) return "";
    if (url.pathname === "/profile.php") {
      const id = url.searchParams.get("id");
      return id ? `id:${id}` : "";
    }
    const seg = url.pathname.replace(/\/$/, "").slice(1).toLowerCase();
    return /^[a-z0-9.-]{2,60}$/.test(seg) ? `u:${seg}` : "";
  } catch { return ""; }
};

const FB_HOST = /(^|\.)facebook\.com$/i;
const VK_HOST = /(^|\.)vk(ontakte)?\.(com|ru)$/i;
const TG_HOST = /(^|\.)t\.me$/i;
// First success wins: Facebook photo is the canonical one for a graph node;
// VK/Telegram are fallbacks for networks reachable without VPN.
const HOST_PRIORITY = [FB_HOST, VK_HOST, TG_HOST];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function reachable(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: "follow", method: "GET" });
    return res.status < 500;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOgImage(pageUrl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(pageUrl, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
        "Accept-Language": "ru-RU,ru;q=0.9,en;q=0.8",
      },
    });
    if (!res.ok) return "";
    const html = await res.text();
    const m = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
      || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
    return m ? m[1].replace(/&amp;/g, "&") : "";
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

console.log("preflight networks...");
const okFb = await reachable("https://www.facebook.com/");
const okVk = await reachable("https://vk.com/");
const okTg = await reachable("https://t.me/");
console.log(`facebook=${okFb} vk=${okVk} telegram=${okTg}`);
const allowed = [okFb, okVk, okTg];

console.log("reading graph nodes...");
const nodeLines = psql(`COPY (SELECT node_key, url FROM fb_graph_nodes WHERE photo_url IS NULL) TO STDOUT`).trim().split("\n").filter(Boolean);
console.log("nodes without photo:", nodeLines.length);

console.log("reading contacts...");
const contactLines = psql(`COPY (SELECT links_json, avatar_url FROM contact_overrides WHERE user_id='bbd4e87d-520b-44c7-8091-d453c771bdbb' AND deleted_at IS NULL AND links_json::text ILIKE '%facebook%') TO STDOUT`).trim().split("\n").filter(Boolean);
console.log("contacts with facebook link:", contactLines.length);

// contact key -> { links, avatar }
const contactsByKey = new Map();
for (const line of contactLines) {
  const sep = line.indexOf("\t");
  let links = [];
  try { links = JSON.parse(line.slice(0, sep) || "[]"); } catch { continue; }
  const avatar = line.slice(sep + 1).trim();
  for (const l of links) {
    const key = norm(l.url);
    if (key && !contactsByKey.has(key)) contactsByKey.set(key, { links, avatar });
  }
}

const byContact = new Map();
for (const line of nodeLines) {
  const sep = line.indexOf("\t");
  const url = line.slice(sep + 1);
  const nk = norm(url);
  if (!nk) continue;
  const contact = contactsByKey.get(nk);
  if (!contact) continue;
  const list = byContact.get(contact) || [];
  list.push(line.slice(0, sep));
  byContact.set(contact, list);
}
console.log("unique contacts to resolve:", byContact.size);

if (DRY_RUN) {
  let withCandidates = 0;
  for (const [contact] of byContact) {
    const has = contact.links.some((l) => {
      try {
        const host = new URL(l.url).hostname;
        return HOST_PRIORITY.some((h, i) => allowed[i] && h.test(host));
      } catch { return false; }
    });
    if (has) withCandidates += 1;
  }
  console.log(`DRY RUN: ${withCandidates} contacts have at least one reachable candidate link`);
  process.exit(0);
}

function applyUpdates(updates) {
  if (!updates.length) return;
  const esc = (s) => s.replace(/'/g, "''");
  const sql = updates.map(([k, u]) => `UPDATE fb_graph_nodes SET photo_url='${esc(u)}' WHERE node_key='${esc(k)}';`).join("\n");
  spawnSync(
    "ssh",
    ["-o", "BatchMode=yes", "-o", "ConnectTimeout=12", "rollapp-production",
      "sudo -n -u postgres psql -d rollapp -q"],
    { input: sql, encoding: "utf8", timeout: 120000 },
  );
}

let resolved = 0;
let failed = 0;
let pending = [];
let done = 0;
const TOTAL = byContact.size;

for (const [contact, nodeKeys] of byContact) {
  done += 1;
  let photo = "";
  const candidates = contact.links
    .map((l) => { try { return new URL(l.url); } catch { return null; } })
    .filter(Boolean)
    .sort((a, b) => {
      const rank = (u) => { const i = HOST_PRIORITY.findIndex((h) => h.test(u.hostname)); return i === -1 || !allowed[i] ? 99 : i; };
      return rank(a) - rank(b);
    });
  for (const url of candidates) {
    const rankIdx = HOST_PRIORITY.findIndex((h) => h.test(url.hostname));
    if (rankIdx === -1 || !allowed[rankIdx]) continue;
    photo = await fetchOgImage(url.href);
    if (photo) break;
    await sleep(800);
  }
  if (photo) {
    resolved += 1;
    for (const k of nodeKeys) pending.push([k, photo]);
  } else {
    failed += 1;
  }
  if (done % 10 === 0 || done === TOTAL) {
    applyUpdates(pending);
    console.log(`[${new Date().toISOString().slice(11, 19)}] ${done}/${TOTAL} resolved=${resolved} failed=${failed}`);
    pending = [];
  }
  await sleep(500);
}
applyUpdates(pending);
console.log(`DONE resolved=${resolved} failed=${failed}`);
