export const CONTACT_GRAPH_FORMAT = "rollapp-contact-graph";
export const CONTACT_GRAPH_FILE_LIMIT = 4 * 1024 * 1024;

export function parseContactGraph(value, ownerId) {
  if (!ownerId || value?.format !== CONTACT_GRAPH_FORMAT || value.version !== 1 || !Array.isArray(value.contacts) || value.contacts.length > 10_000) {
    throw new Error("Выберите JSON-файл графа контактов Rollapp.");
  }
  if (value.ownerId !== ownerId) throw new Error("Граф подготовлен для другого аккаунта Rollapp.");
  const contacts = new Map();
  for (const contact of value.contacts) {
    const { id, name } = contact ?? {};
    if (typeof id !== "string" || !id.trim() || id.length > 240 || typeof name !== "string" || !name.trim() || name.length > 500 || contacts.has(id)) {
      throw new Error("В графе есть некорректные или повторяющиеся контакты.");
    }
    contacts.set(id, { id, name });
  }
  return [...contacts.values()].sort((left, right) => left.name.localeCompare(right.name, "ru"));
}

const FACEBOOK_HOSTS = new Set(["facebook.com", "www.facebook.com", "web.facebook.com", "m.facebook.com", "mbasic.facebook.com", "fb.com", "www.fb.com"]);

export function facebookProfileKey(href) {
  if (typeof href !== "string") return "";
  try {
    const url = new URL(href);
    if (!FACEBOOK_HOSTS.has(url.hostname) || !["http:", "https:"].includes(url.protocol) || url.username || url.password) return "";
    const id = url.pathname === "/profile.php" ? url.searchParams.get("id") : url.pathname.match(/^\/(?:people\/[^/]+\/)?(\d+)\/?$/u)?.[1];
    if (/^\d+$/u.test(id || "")) return `id:${id}`;
    const slug = url.pathname.match(/^\/([\w.]+)\/?$/u)?.[1]?.toLowerCase();
    if (slug && !["profile.php", "friends", "groups", "pages", "watch", "marketplace", "photo", "me", "login", "settings"].includes(slug)) return `slug:${slug}`;
  } catch { /* The archive may contain values that are not profile URLs. */ }
  return "";
}

export function parseFacebookFriends(value) {
  const entries = Array.isArray(value) ? value : value?.friends_v2 ?? value?.friends;
  if (!Array.isArray(entries) || entries.length > 10_000) throw new Error("Не найден список друзей в JSON Facebook.");
  return entries.map(entry => {
    if (!entry || typeof entry !== "object") throw new Error("Некорректная запись в списке друзей Facebook.");
    const fields = Object.values(entry.string_map_data || {});
    const urls = [entry.href, entry.url, entry.profile_url, entry.uri, ...fields.map(field => field?.href)].filter(facebookProfileKey);
    const name = [entry.name, entry.title, entry.string_map_data?.Name?.value].find(value => typeof value === "string" && value.trim()) || "";
    if (!name && !urls.length) throw new Error("В списке Facebook есть запись без имени и ссылки.");
    return { name, urls };
  });
}

export function matchFacebookFriends(friends, contacts, visibleFriendKeys = []) {
  const compareName = name => String(name || "").normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("ru");
  const keys = new Set(visibleFriendKeys);
  for (const friend of friends) {
    for (const href of friend.urls) {
      const key = facebookProfileKey(href);
      if (key) keys.add(key);
    }
  }
  const byKey = new Map();
  const byName = new Map();
  for (const contact of contacts) {
    const name = compareName(contact.name);
    if (name) byName.set(name, (byName.get(name) || 0) + 1);
    for (const link of contact.links) {
      const key = facebookProfileKey(link?.url);
      if (!keys.has(key)) continue;
      if (!byKey.has(key)) byKey.set(key, new Map());
      byKey.get(key).set(contact.id, contact);
    }
  }
  const matched = new Map();
  let ambiguousProfiles = 0;
  for (const candidates of byKey.values()) {
    if (candidates.size !== 1) {
      ambiguousProfiles += 1;
      continue;
    }
    for (const { id, name } of candidates.values()) matched.set(id, { id, name });
  }
  return {
    contacts: [...matched.values()],
    ambiguousProfiles,
    archiveProfilesWithUrls: friends.filter(friend => friend.urls.some(facebookProfileKey)).length,
    archiveNameMatches: friends.filter(friend => byName.has(compareName(friend.name))).length,
  };
}
