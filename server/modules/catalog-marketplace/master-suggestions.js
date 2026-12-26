import pg from "pg";
import { readFileSync } from "node:fs";

// Same PostgreSQL cluster, credentials and transport as Rollapp, separate database.
export function catalogConnection(env) {
  const config = { max: 1, idleTimeoutMillis: 3000, connectionTimeoutMillis: 2500,
    statement_timeout: 1800, options: "-c default_transaction_read_only=on", application_name: "rollapp-title-search" };
  if (env.DATABASE_URL) {
    const url = new URL(env.DATABASE_URL);
    url.pathname = "/rollout_catalog";
    url.searchParams.delete("database");
    url.searchParams.delete("options");
    config.connectionString = url.toString();
    if (url.searchParams.get("host")?.startsWith("/")) return config;
  } else {
    if (!env.PGHOST) throw new Error("Missing production PostgreSQL configuration");
    config.database = "rollout_catalog";
    if (env.PGHOST.startsWith("/")) return config;
  }
  if (!config.connectionString || !new URL(config.connectionString).searchParams.has("sslrootcert")) {
    config.ssl = { rejectUnauthorized: true,
      ca: readFileSync(env.PGSSL_CA_PATH || new URL("../../../certs/rollapp-production-ca.crt", import.meta.url), "utf8"),
      ...(env.PGSSL_SERVERNAME && { servername: env.PGSSL_SERVERNAME }) };
  }
  return config;
}

let pool;
async function readTitles(sql, params) {
  if (!pool) {
    pool = new pg.Pool(catalogConnection(process.env));
    pool.on("error", error => console.error("[master-catalog] connection", error.code));
  }
  return pool.query(sql, params);
}

export function createProductSuggestions({ read = readTitles, now = Date.now } = {}) {
  const cache = new Map();
  const pending = new Map();
  async function lookup(key) {
    const { rows } = await read(`
      WITH titles AS (
        SELECT trim(name) AS title, replace(lower(trim(name)), 'ё', 'е') AS normalized
        FROM catalog.model
        WHERE position($1 in replace(lower(name), 'ё', 'е')) > 0
          AND length(trim(name)) BETWEEN 3 AND 160
      )
      SELECT min(title) AS title FROM titles
      GROUP BY normalized
      ORDER BY (normalized = $1) DESC, starts_with(normalized, $1) DESC,
               position($1 in normalized), length(normalized), normalized
      LIMIT 8`, [key]);
    // Installed iOS versions decode description as a required string.
    const items = rows.filter(({ title }) => title.length <= 160).map(({ title }) => ({ id: title, title, description: "" }));
    if (cache.size >= 256) cache.delete(cache.keys().next().value);
    cache.set(key, { items, expires: now() + 60_000 });
    return items;
  }
  return {
    async search(query) {
      const key = query.toLocaleLowerCase("ru").replaceAll("ё", "е");
      const hit = cache.get(key);
      if (hit?.expires > now()) return hit.items;
      if (!pending.has(key)) {
        if (pending.size >= 8) throw new ProductSuggestionsError(429, 2);
        pending.set(key, lookup(key).finally(() => pending.delete(key)));
      }
      return pending.get(key);
    },
  };
}

export class ProductSuggestionsError extends Error {
  constructor(status = 503, retryAfterSeconds = 0) {
    super(status === 429 ? "Подсказки заняты. Можно продолжить ввод вручную." : "Каталог временно недоступен. Можно ввести название вручную.");
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
