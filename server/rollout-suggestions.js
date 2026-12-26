const endpoint = "https://catalog-origin.xn--80avakjqg.xn--p1ai/api/master";
const normalize = text => text.toLowerCase().replaceAll("ё", "е").replace(/\s+/g, " ").trim();

export function rolloutTitles(rows, query) {
  const seen = new Set();
  const needle = normalize(query);
  const ranked = [];
  for (const row of rows) {
    const title = typeof row?.values?.title === "string" && row.values.title.trim();
    if (!title || title.length > 160 || typeof row.id !== "string" || !row.id) continue;
    const key = normalize(title);
    if (seen.has(key)) continue;
    seen.add(key);
    const position = key.indexOf(needle);
    // Prefer the model itself over accessories mentioning it. Keep catalogue
    // matches on aliases and barcodes when the title has no literal match.
    const rank = key === needle ? -1 : position < 0 ? Infinity : position;
    ranked.push({rank, item:{id:row.id, title, source:"Rollout"}});
  }
  return ranked.sort((a,b) => a.rank - b.rank).slice(0,8).map(row => row.item);
}

export function createRolloutSuggestions(fetchImpl = fetch) {
  const cache = new Map();
  const pending = new Map();
  async function load(query) {
    const response = await fetchImpl(endpoint, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(4000),
      headers: { "Content-Type": "application/json", Origin: "https://xn--80avakjqg.xn--p1ai" },
      body: JSON.stringify({ q: query, filters: {}, limit: 48 }),
    });
    if (!response.ok || !response.body) throw new Error("Rollout unavailable");
    let size = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 2_000_000) throw new Error("Oversized Rollout response");
      chunks.push(chunk);
    }
    const {rows} = JSON.parse(Buffer.concat(chunks).toString());
    if (!Array.isArray(rows)) throw new Error("Invalid Rollout response");
    return rolloutTitles(rows, query);
  }
  return async query => {
    const key = normalize(query);
    const hit = cache.get(key);
    if (hit?.expires > Date.now()) return hit.items;
    if (pending.has(key)) return pending.get(key);
    if (pending.size >= 8) throw new Error("Rollout busy");
    const task = load(query).then(items => {
      if (cache.size >= 128) cache.delete(cache.keys().next().value);
      cache.set(key, {items, expires:Date.now()+60000});
      return items;
    }).finally(() => pending.delete(key));
    pending.set(key, task);
    return task;
  };
}
