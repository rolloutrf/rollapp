// Imports the crawled Facebook friends graph into the production PostgreSQL
// database. Follows the connection pattern of import-ohmywishes-brands.mjs:
// direct TLS by default (no SSH tunnel), Lockbox password resolution, and a
// read-only target verification before any write. Only fb_graph_* tables are
// touched; re-imports replace the previous snapshot of those tables.
import "dotenv/config";
import dotenv from "dotenv";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GRAPH_DIR = path.resolve(__dirname, "../fb-graph");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS fb_graph_nodes (
  node_key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  mutual INTEGER,
  degree INTEGER NOT NULL DEFAULT 0,
  community INTEGER,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS fb_graph_edges (
  source_key TEXT NOT NULL REFERENCES fb_graph_nodes(node_key),
  target_key TEXT NOT NULL REFERENCES fb_graph_nodes(node_key),
  PRIMARY KEY (source_key, target_key)
);
CREATE INDEX IF NOT EXISTS idx_fb_graph_edges_target ON fb_graph_edges(target_key);
CREATE INDEX IF NOT EXISTS idx_fb_graph_nodes_community ON fb_graph_nodes(community);
CREATE TABLE IF NOT EXISTS fb_graph_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

async function productionDatabase() {
  dotenv.config({ path: ".env.local", override: false, quiet: true });
  if (!process.env.DATABASE_URL && !process.env.PGHOST) throw new Error("Production PostgreSQL не настроен.");
  if (process.env.ROLLAPP_DATABASE_CONNECTION === "tunnel") {
    const { readTunnelConfig, startTunnel, createProductionDatabaseEnvironment } = await import("./production-db-tunnel.mjs");
    const config = readTunnelConfig();
    try {
      const tunnel = await startTunnel();
      if (!tunnel.ready) throw new Error("Production-туннель не готов.");
    } catch (error) {
      if (!String(error.message).includes("уже занят другим процессом")) throw error;
    }
    Object.assign(process.env, createProductionDatabaseEnvironment(process.env, config));
  }
  process.env.DEMO_MODE = "false";
  if (!process.env.PGPASSWORD && !process.env.DATABASE_URL && process.env.YC_LOCKBOX_SECRET_ID) {
    const { loadLockboxValue } = await import("../server/modules/runtime/lockbox.js");
    process.env.PGPASSWORD = await loadLockboxValue(process.env.YC_LOCKBOX_SECRET_ID, process.env.YC_LOCKBOX_SECRET_KEY || "postgresql_password");
  }
  const database = await import("../server/db.js");
  if (database.isMemoryDatabase) throw new Error("Импорт в локальную базу запрещён.");
  return database;
}

function graphData() {
  const state = JSON.parse(readFileSync(path.join(GRAPH_DIR, "crawl-state.json"), "utf8"));
  const raw = readFileSync(path.join(GRAPH_DIR, "site", "data.js"), "utf8");
  const graph = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
  const communities = new Map(graph.nodes.map((node) => [node.id, node.comm]));
  const nodes = Object.entries(state.nodes).map(([key, value]) => ({
    key,
    name: value.name,
    url: graph.nodes.find((node) => node.id === key)?.url
      || ((key.startsWith("id:") ? "https://www.facebook.com/profile.php?id=" + key.slice(3) : "https://www.facebook.com/" + key.slice(2))),
    mutual: value.mutual ?? null,
    degree: value.deg ?? 0,
    community: communities.get(key) ?? null,
  }));
  const nodeKeys = new Set(Object.keys(state.nodes));
  const seenEdges = new Set();
  const edges = [];
  for (const [a, b] of state.edges) {
    if (a === b || !nodeKeys.has(a) || !nodeKeys.has(b)) continue;
    const edgeKey = `${a}${b}`;
    if (seenEdges.has(edgeKey)) continue;
    seenEdges.add(edgeKey);
    edges.push([a, b]);
  }
  return { state, nodes, edges };
}

async function insertBatched(client, sql, rows, batchSize = 500) {
  for (let offset = 0; offset < rows.length; offset += batchSize) {
    const batch = rows.slice(offset, offset + batchSize);
    const values = [];
    const params = [];
    batch.forEach((row, index) => {
      const base = index * row.length;
      values.push("(" + row.map((_, column) => `$${base + column + 1}`).join(",") + ")");
      params.push(...row);
    });
    await client.query(sql + values.join(","), params);
  }
}

async function main() {
  const database = await productionDatabase();
  const { state, nodes, edges } = graphData();
  const expectedDatabase = process.env.DATABASE_URL
    ? decodeURIComponent(new URL(process.env.DATABASE_URL).pathname.slice(1))
    : process.env.PGDATABASE;

  const target = await database.query("SELECT current_database() AS database, current_user AS role");
  if (target.rows[0].database !== expectedDatabase) {
    throw new Error(`Целевая база не совпадает: подключение к "${target.rows[0].database}", ожидалась "${expectedDatabase}".`);
  }
  console.log(`Цель: production PostgreSQL "${target.rows[0].database}" (роль ${target.rows[0].role}).`);

  await database.transaction(async (client) => {
    await client.query(SCHEMA);
    await client.query("TRUNCATE fb_graph_edges, fb_graph_nodes CASCADE");
    await insertBatched(
      client,
      "INSERT INTO fb_graph_nodes (node_key, name, url, mutual, degree, community) VALUES ",
      nodes.map((node) => [node.key, node.name, node.url, node.mutual, node.degree, node.community]),
    );
    await insertBatched(
      client,
      "INSERT INTO fb_graph_edges (source_key, target_key) VALUES ",
      edges,
    );
    await insertBatched(
      client,
      "INSERT INTO fb_graph_meta (key, value) VALUES ",
      [
        ["visited_pages", String(state.visited.length)],
        ["nodes", String(nodes.length)],
        ["edges", String(edges.length)],
        ["frontier_remaining", String(state.frontier.length)],
        ["method", "BFS sampled crawl: edge = co-appearance in a friends batch (mutual-friends first)"],
        ["imported_at", new Date().toISOString()],
      ],
    );
  });

  const check = await database.query(`
    SELECT (SELECT COUNT(*) FROM fb_graph_nodes)::int AS nodes,
           (SELECT COUNT(*) FROM fb_graph_edges)::int AS edges,
           (SELECT COUNT(DISTINCT community) FROM fb_graph_nodes WHERE community IS NOT NULL)::int AS communities,
           (SELECT COUNT(*) FROM fb_graph_meta)::int AS meta_rows`);
  const row = check.rows[0];
  if (row.nodes !== nodes.length || row.edges !== edges.length) {
    throw new Error(`Проверка записи не пройдена: ожидалось ${nodes.length} узлов и ${edges.length} рёбер, в базе ${row.nodes}/${row.edges}.`);
  }
  console.log(`Импорт завершён: ${row.nodes} узлов, ${row.edges} рёбер, ${row.communities} сообществ, ${row.meta_rows} мета-записей.`);
  await database.pool.end();
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
