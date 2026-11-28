import { readFile, writeFile } from "node:fs/promises";

const args = new Set(process.argv.slice(2));
const unknown = [...args].filter(arg => arg !== "--apply" && !arg.startsWith("--slug=") && !arg.startsWith("--limit=") && !arg.startsWith("--concurrency="));
if (unknown.length) throw new Error(`Unknown arguments: ${unknown.join(", ")}`);

const valueArg = name => [...args].find(arg => arg.startsWith(`${name}=`))?.slice(name.length + 1) || "";
const positiveInteger = (value, fallback, name) => {
  if (!value) return fallback;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw new Error(`${name} must be a positive integer`);
  return number;
};

const apply = args.has("--apply");
const onlySlug = valueArg("--slug");
const limit = positiveInteger(valueArg("--limit"), Number.MAX_SAFE_INTEGER, "--limit");
const concurrency = positiveInteger(valueArg("--concurrency"), 4, "--concurrency");
const maximumPhotos = 6;
const fileUrl = new URL("./seed-data/places-spb-yandex-enrichment.json", import.meta.url);
const enrichment = JSON.parse(await readFile(fileUrl, "utf8"));
const places = (Array.isArray(enrichment?.places) ? enrichment.places : [])
  .filter(place => place?.match?.status === "matched" && place?.yandex?.id && place?.yandex?.yandexUrl)
  .filter(place => !onlySlug || place.slug === onlySlug)
  .slice(0, limit);

if (onlySlug && !places.length) throw new Error(`Matched place not found: ${onlySlug}`);

const galleryUrl = value => {
  const url = new URL(value);
  url.pathname = `${url.pathname.replace(/\/?$/, "/")}gallery/`.replace("//gallery/", "/gallery/");
  url.search = "";
  url.hash = "";
  return url.href;
};

const photoUrl = template => {
  if (typeof template !== "string" || !template) return "";
  const value = template.replace("%s", "L_height").replace("{size}", "L_height");
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "avatars.mds.yandex.net" ? url.href : "";
  } catch {
    return "";
  }
};

const photoKey = value => {
  const url = new URL(value);
  const parts = url.pathname.split("/");
  parts.pop();
  return `${url.origin}${parts.join("/")}`;
};

function extractGallery(html, businessId) {
  const match = html.match(/<script type="application\/json" class="state-view">([\s\S]*?)<\/script>/);
  if (!match) throw new Error("Yandex Maps state-view was not found");
  const state = JSON.parse(match[1]);
  const queue = [state];
  while (queue.length) {
    const value = queue.shift();
    if (!value || typeof value !== "object") continue;
    if (String(value.id || "") === String(businessId) && Array.isArray(value.photos?.items)) {
      return value.photos.items.map(item => photoUrl(item?.urlTemplate)).filter(Boolean);
    }
    if (Array.isArray(value)) queue.push(...value);
    else queue.push(...Object.values(value));
  }
  return [];
}

async function fetchGallery(place) {
  const url = galleryUrl(place.yandex.yandexUrl);
  let lastError;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: {
          "Accept-Language": "ru-RU,ru;q=0.9",
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/151 Safari/537.36",
        },
        redirect: "follow",
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return { place, url, photos: extractGallery(await response.text(), place.yandex.id), error: null };
    } catch (error) {
      lastError = error;
      if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 500));
    }
  }
  return { place, url, photos: [], error: lastError };
}

const results = [];
let cursor = 0;
let completed = 0;
async function worker() {
  while (cursor < places.length) {
    const index = cursor;
    cursor += 1;
    results[index] = await fetchGallery(places[index]);
    completed += 1;
    if (completed % 25 === 0 || completed === places.length) console.log(`Fetched ${completed}/${places.length} galleries`);
  }
}
await Promise.all(Array.from({ length: Math.min(concurrency, places.length) }, () => worker()));

for (const result of results) {
  const candidates = [result.place.yandex.photoUrl, ...(result.photos || [])].map(photoUrl).filter(Boolean);
  const keys = new Set();
  result.photoUrls = candidates.filter(url => {
    const key = photoKey(url);
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  }).slice(0, maximumPhotos);
}

const successful = results.filter(result => !result.error);
const withGallery = results.filter(result => result.photoUrls.length > 1);
const failures = results.filter(result => result.error);
console.log(`Gallery summary: ${withGallery.length}/${results.length} places have multiple photos; ${successful.length} pages fetched; ${failures.length} failed.`);
for (const result of failures.slice(0, 10)) console.warn(`${result.place.slug}: ${result.error.message}`);

if (apply) {
  const bySlug = new Map(results.map(result => [result.place.slug, result.photoUrls]));
  enrichment.places = enrichment.places.map(place => {
    const photoUrls = bySlug.get(place.slug);
    return photoUrls ? { ...place, yandex: { ...place.yandex, photoUrls } } : place;
  });
  await writeFile(fileUrl, `${JSON.stringify(enrichment, null, 2)}\n`);
  console.log(`Saved galleries for ${results.length} places to ${fileUrl.pathname}`);
} else {
  console.log("READ ONLY. Pass --apply to update the enrichment file.");
}
