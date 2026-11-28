const SCOUT_HOSTS = new Set(["thescouts.ru", "www.thescouts.ru"]);
const SCOUT_IMAGE_HOSTS = new Set([
  "scouts.storage.yandexcloud.net",
  "cdn.thescouts.ru",
  "33a50f66-scouts.s3.twcstorage.ru",
]);

export const SCOUT_PLACES_URL = "https://thescouts.ru/place/";
export const SCOUT_SOURCE = "thescouts";
export const SCOUT_LINK_TYPE = "the-scouts";

const SPB_REGION = Object.freeze({
  minimumLatitude: 59.45,
  maximumLatitude: 60.25,
  minimumLongitude: 29.3,
  maximumLongitude: 31.15,
});

// The source sometimes uses a venue concept or a transliterated spelling for
// another branch of the same brand. Rollapp stores one listing per brand and
// keeps its branches in addresses, so these names intentionally share a group.
const SCOUT_BRAND_ALIASES = new Map([
  ["asterbakery", "aster"],
  ["большекофе", "bolshecoffee"],
  ["bolshecoffeeroasters", "bolshecoffee"],
  ["casimircoffee", "casimir"],
]);

// Curated aliases only bridge known spelling differences in the existing
// Rollapp catalog. They are not a general fuzzy-name dictionary.
const EXISTING_PLACE_ALIASES = new Map([
  ["avgvst", ["avgvstavgvstкофе"]],
  ["bolshecoffee", ["большекоферостерс"]],
  ["gabybistro", ["gaby"]],
  ["gotcha", ["готча"]],
  ["кафестарт", ["старт"]],
  ["kosplace", ["kos"]],
  ["круч", ["кручкафемариныкруч"]],
  ["madespressoteam", ["metmadespressoteam"]],
  ["svetcafe", ["свет"]],
  ["сцепка", ["сцепкаcoffee"]],
]);

export function normalizeScoutName(value) {
  return String(value || "")
    .normalize("NFKC")
    .trim()
    .toLocaleLowerCase("ru-RU")
    .replace(/ё/g, "е")
    .replace(/&/g, "and")
    .replace(/[^a-zа-я0-9]+/g, "");
}

const cleanText = value => String(value || "").replace(/\s+/g, " ").trim();

const normalizeAddress = value => String(value || "")
  .normalize("NFKC")
  .toLocaleLowerCase("ru-RU")
  .replace(/ё/g, "е")
  .replace(/петроградской\s+стороны|п\.?\s*с\.?/gu, "пс")
  .replace(/васильевского\s+острова|в\.?\s*о\.?/gu, "во")
  .replace(/\b(?:улица|ул|проспект|просп|пр-?кт|пр|переулок|пер|набережная|наб)\.?\b/gu, "")
  .replace(/\b(?:корпус|корп|к)\.?\s*(\d+)/gu, "к$1")
  .replace(/[^a-zа-я0-9]+/g, "");

const uniqueBy = (values, key) => {
  const seen = new Set();
  return values.filter(value => {
    const identity = key(value);
    if (!identity || seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
};

function canonicalScoutName(value) {
  const normalized = normalizeScoutName(value);
  return SCOUT_BRAND_ALIASES.get(normalized) || normalized;
}

function validScoutPageUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" && SCOUT_HOSTS.has(url.hostname.toLowerCase()) && /^\/place\/[^/]+\/?$/u.test(url.pathname)
      ? url.href
      : "";
  } catch { return ""; }
}

export function validScoutImageUrl(value) {
  try {
    const url = new URL(String(value));
    const host = url.hostname.toLowerCase();
    const officialStorage = SCOUT_IMAGE_HOSTS.has(host)
      || (host === "s3.twcstorage.ru" && url.pathname.startsWith("/33a50f66-scouts/"));
    return url.protocol === "https:"
      && officialStorage
      && !url.pathname.toLocaleLowerCase("en-US").endsWith(".heic")
      ? url.href
      : "";
  } catch { return ""; }
}

function instagramUrl(value) {
  const handle = cleanText(value)
    .replace(/^https?:\/\/(?:www\.)?instagram\.com\//i, "")
    .replace(/^@/, "")
    .replace(/[/?#].*$/, "");
  return handle && /^[a-z0-9._]+$/i.test(handle) ? `https://www.instagram.com/${handle}/` : "";
}

function yandexSearchUrl(name, address) {
  const text = [cleanText(name), cleanText(address), "Санкт-Петербург"].filter(Boolean).join(" ");
  return `https://yandex.ru/maps/?text=${encodeURIComponent(text)}`;
}

function scheduleText(schedule) {
  if (!schedule || typeof schedule !== "object") return "";
  const days = [
    ["mon", "пн"], ["tue", "вт"], ["wed", "ср"], ["thu", "чт"],
    ["fri", "пт"], ["sat", "сб"], ["sun", "вс"],
  ];
  const ranges = days.map(([key, label]) => {
    const hours = schedule[key];
    return hours?.open && hours?.close ? { label, value: `${hours.open}–${hours.close}` } : { label, value: "выходной" };
  });
  if (ranges.every(({ value }) => value === ranges[0].value)) return `ежедневно ${ranges[0].value}`;
  const groups = [];
  for (const range of ranges) {
    const previous = groups.at(-1);
    if (previous?.value === range.value) previous.labels.push(range.label);
    else groups.push({ labels: [range.label], value: range.value });
  }
  return groups.map(({ labels, value }) => `${labels.length > 1 ? `${labels[0]}–${labels.at(-1)}` : labels[0]} ${value}`).join("; ");
}

export function parseScoutPlacesHtml(html) {
  const match = String(html || "").match(/places\s*=\s*(\[[\s\S]*?\]);/u);
  if (!match) throw new Error("The Scouts payload was not found in the places page.");
  const places = JSON.parse(match[1]);
  if (!Array.isArray(places)) throw new Error("The Scouts payload must be an array.");
  return places;
}

export function selectScoutCoffeePlaces(places) {
  return places.filter(place => {
    const [latitude, longitude] = Array.isArray(place?.location) ? place.location : [];
    return place && place.archived !== true && place.is_published !== false
      && Number.isFinite(Number(latitude)) && Number.isFinite(Number(longitude))
      && Number(latitude) >= SPB_REGION.minimumLatitude && Number(latitude) <= SPB_REGION.maximumLatitude
      && Number(longitude) >= SPB_REGION.minimumLongitude && Number(longitude) <= SPB_REGION.maximumLongitude
      && Array.isArray(place.tags) && place.tags.includes("Кофейня")
      && cleanText(place.name) && cleanText(place.discount);
  });
}

export function groupScoutCoffeePlaces(records) {
  const groups = new Map();
  for (const record of records) {
    const key = canonicalScoutName(record.name);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }
  return [...groups.entries()].map(([key, values]) => ({
    key,
    records: values.sort((left, right) => Number(left.id) - Number(right.id)),
  })).sort((left, right) => left.key.localeCompare(right.key, "ru"));
}

function sourceLink(record) {
  const url = validScoutPageUrl(`${SCOUT_PLACES_URL}${encodeURIComponent(cleanText(record.discount))}`);
  const photos = uniqueBy((record.images || []).map(validScoutImageUrl).filter(Boolean), value => value).slice(0, 6);
  const [latitude, longitude] = record.location;
  return {
    type: SCOUT_LINK_TYPE,
    url,
    id: String(record.id),
    title: cleanText(record.name),
    address: cleanText(record.adress),
    coordinates: [Number(longitude), Number(latitude)],
    tags: uniqueBy((record.tags || []).map(cleanText).filter(Boolean), value => value.toLocaleLowerCase("ru-RU")),
    workingTimeText: scheduleText(record.working_hours),
    imageUrl: photos[0] || "",
    photoUrls: photos,
  };
}

function coordinatesFromListing(listing) {
  const links = Array.isArray(listing?.links) ? listing.links : [];
  for (const type of ["yandex-maps", SCOUT_LINK_TYPE]) {
    const source = links.find(link => link?.type === type && Array.isArray(link.coordinates));
    const [longitude, latitude] = source?.coordinates || [];
    if (Number.isFinite(Number(longitude)) && Number.isFinite(Number(latitude))) return [Number(longitude), Number(latitude)];
  }
  return null;
}

function distanceMeters(first, second) {
  if (!first || !second) return Number.POSITIVE_INFINITY;
  const radians = degrees => degrees * Math.PI / 180;
  const latitudeDelta = radians(second[1] - first[1]);
  const longitudeDelta = radians(second[0] - first[0]);
  const haversine = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(radians(first[1])) * Math.cos(radians(second[1])) * Math.sin(longitudeDelta / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

function namesRelated(first, second) {
  if (!first || !second) return false;
  if (first === second) return true;
  const shorter = first.length <= second.length ? first : second;
  const longer = first.length > second.length ? first : second;
  return shorter.length >= 4 && longer.includes(shorter);
}

function generatedDescription(value) {
  const text = cleanText(value);
  return / в Санкт-Петербурге\. Адрес: .+[.!?…]$/u.test(text)
    || / в подборке мест Санкт-Петербурга[.!?…]$/u.test(text);
}

function scoutDescription(records) {
  const descriptions = records.map(record => cleanText(record.description)).filter(Boolean).sort((a, b) => b.length - a.length);
  const description = descriptions[0] || "Кофейня из петербургской кофейной карты The Scouts.";
  return description.length <= 1000 ? description : `${description.slice(0, 999).trimEnd()}…`;
}

function scoutAddresses(records) {
  return uniqueBy(records.map(record => cleanText(record.adress)).filter(Boolean), normalizeAddress);
}

function displayName(records) {
  return cleanText(records[0]?.name).slice(0, 160);
}

function listingMatch(group, existing) {
  const recordIds = new Set(group.records.map(record => String(record.id)));
  const imported = existing.filter(listing => (listing.links || []).some(link => link?.type === SCOUT_LINK_TYPE && recordIds.has(String(link.id))));
  if (imported.length === 1) return { listing: imported[0], reason: "scout-id" };

  const recordCoordinates = group.records.map(record => [Number(record.location[1]), Number(record.location[0])]);
  const exact = existing.filter(listing => {
    if (normalizeScoutName(listing.name) !== group.key) return false;
    const category = normalizeScoutName([listing.category_label, listing.category, listing.subcategory].filter(Boolean).join(" "));
    if (/(?:коф|кафе|пекар)/u.test(category)) return true;
    const coordinates = coordinatesFromListing(listing);
    return coordinates && recordCoordinates.some(record => distanceMeters(record, coordinates) <= 120);
  });
  if (exact.length === 1) return { listing: exact[0], reason: "exact-name" };

  const aliasNames = new Set(EXISTING_PLACE_ALIASES.get(group.key) || []);
  const aliases = existing.filter(listing => aliasNames.has(normalizeScoutName(listing.name)));
  if (aliases.length === 1) return { listing: aliases[0], reason: "curated-alias" };

  const relatedNearby = existing.filter(listing => {
    const name = normalizeScoutName(listing.name);
    if (!namesRelated(group.key, name)) return false;
    const coordinates = coordinatesFromListing(listing);
    return coordinates && recordCoordinates.some(record => distanceMeters(record, coordinates) <= 120);
  });
  if (relatedNearby.length === 1) return { listing: relatedNearby[0], reason: "nearby-related-name" };
  return { listing: null, reason: relatedNearby.length > 1 ? "ambiguous" : "new" };
}

function mergeLinks(existingLinks, records, name, address) {
  const kept = (Array.isArray(existingLinks) ? existingLinks : []).filter(link => link?.type !== SCOUT_LINK_TYPE);
  const scoutLinks = records.map(sourceLink).filter(link => link.url);
  const instagramLinks = uniqueBy(records.map(record => instagramUrl(record.instagram)).filter(Boolean), value => value)
    .filter(url => !kept.some(link => link?.type === "instagram" && link.url === url))
    .map(url => ({ type: "instagram", url }));
  if (!kept.some(link => link?.type === "yandex-maps" && link.url)) {
    kept.push({ type: "yandex-maps", url: yandexSearchUrl(name, address) });
  }
  return [...kept, ...instagramLinks, ...scoutLinks];
}

function sameJson(first, second) {
  const canonical = value => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
    }
    return value;
  };
  return JSON.stringify(canonical(first)) === JSON.stringify(canonical(second));
}

export function planScoutPlaceImport({ records, existing }) {
  const groups = groupScoutCoffeePlaces(records);
  const placeListings = existing.filter(listing => listing?.space === "places");
  const merged = new Map();
  const additions = [];
  const matchReasons = {};
  const ambiguities = [];
  const matches = [];

  for (const group of groups) {
    const match = listingMatch(group, placeListings);
    matchReasons[match.reason] = (matchReasons[match.reason] || 0) + 1;
    if (match.reason === "ambiguous") ambiguities.push({ name: displayName(group.records), records: group.records.length });
    if (!match.listing) {
      const name = displayName(group.records);
      const addresses = scoutAddresses(group.records);
      const oldest = group.records[0];
      const slugPart = cleanText(oldest.discount).toLocaleLowerCase("en-US").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || String(oldest.id);
      additions.push({
        id: `scout:${oldest.id}`,
        space: "places",
        slug: `scout-${slugPart}`,
        name,
        category: "cafe",
        category_label: "Кофейня",
        subcategory: (group.records.flatMap(record => record.tags || []).includes("Пекарня") ? "кофейня и пекарня" : "кофейня"),
        description: scoutDescription(group.records),
        addresses,
        links: mergeLinks([], group.records, name, addresses[0]),
        source: SCOUT_SOURCE,
      });
      continue;
    }
    matches.push({
      scout: displayName(group.records),
      scoutAddresses: scoutAddresses(group.records),
      existing: match.listing.name,
      existingCategory: match.listing.category_label || match.listing.category || "",
      existingAddresses: match.listing.addresses || [],
      reason: match.reason,
      records: group.records.length,
    });
    const current = merged.get(match.listing.id) || { listing: match.listing, records: [] };
    current.records.push(...group.records);
    merged.set(match.listing.id, current);
  }

  const updates = [];
  for (const { listing, records: matchedRecords } of merged.values()) {
    const recordsForListing = uniqueBy(matchedRecords, record => String(record.id));
    const addresses = uniqueBy([...(listing.addresses || []), ...scoutAddresses(recordsForListing)].map(cleanText).filter(Boolean), normalizeAddress);
    const links = mergeLinks(listing.links, recordsForListing, listing.name, addresses[0]);
    const sourcedDescription = scoutDescription(recordsForListing);
    const description = !cleanText(listing.description) || listing.source === SCOUT_SOURCE || generatedDescription(listing.description)
      ? sourcedDescription
      : listing.description;
    if (!sameJson(addresses, listing.addresses) || !sameJson(links, listing.links) || description !== listing.description) {
      updates.push({ id: listing.id, addresses, links, description });
    }
  }

  return {
    records: records.length,
    groups: groups.length,
    additions,
    updates,
    ambiguities,
    matches,
    matchReasons,
  };
}
