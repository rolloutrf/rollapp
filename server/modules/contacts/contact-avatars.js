import { createHash } from "node:crypto";
import { decodeHtmlEntities } from "../media-import/metadata.js";
import { fetchPublicHtml, fetchPublicImage, MetadataFetchError } from "../media-import/metadata-fetch.js";

const FACEBOOK_HOSTS = new Set(["facebook.com", "www.facebook.com", "web.facebook.com", "m.facebook.com"]);
const facebookProfileHosts = new Set(["facebook.com", "www.facebook.com", "m.facebook.com", "web.facebook.com", "fb.com", "www.fb.com"]);
const SOCIAL_PROFILE_HOSTS = new Set([
  ...FACEBOOK_HOSTS,
  "fb.com", "www.fb.com",
  "instagram.com", "www.instagram.com",
  "linkedin.com", "www.linkedin.com",
  "t.me", "telegram.me", "www.telegram.me", "telegram.org", "www.telegram.org",
  "twitter.com", "www.twitter.com", "x.com", "www.x.com",
  "vk.com", "www.vk.com", "vkontakte.ru", "www.vkontakte.ru",
]);

function avatarError(message = "Фото профиля недоступно", { cause } = {}) {
  return new MetadataFetchError(message, { status: 404, code: "contact_avatar_unavailable", cause });
}

function metaAttributes(source) {
  const attributes = Object.create(null);
  const pattern = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gu;
  for (const match of source.matchAll(pattern)) {
    attributes[match[1].toLocaleLowerCase("en")] = decodeHtmlEntities(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attributes;
}

function isFacebookCdnImage(value) {
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLocaleLowerCase("en");
    return url.protocol === "https:"
      && !url.username
      && !url.password
      && !url.port
      && (hostname === "fbcdn.net" || hostname.endsWith(".fbcdn.net"));
  } catch {
    return false;
  }
}

export function facebookProfileKey(value) {
  try {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol) || !facebookProfileHosts.has(url.hostname) || url.username || url.password || url.port) return "";
    const path = url.pathname.replace(/^\/|\/$/g, "").toLowerCase();
    const explicitId = path === "profile.php" ? url.searchParams.get("id") : /^(?:people\/[^/]+\/)?(\d+)$/u.exec(path)?.[1];
    if (/^\d+$/u.test(explicitId || "")) return `id:${explicitId}`;
    if (path === "profile.php" || !/^[a-z0-9.-]{2,60}$/u.test(path)) return "";
    return `u:${path}`;
  } catch {
    return "";
  }
}

export function facebookProfileUrl(contact) {
  const link = contact?.links?.find((item) => item.label === "Facebook")?.url || "";
  try {
    const url = new URL(link);
    if (url.protocol !== "https:" || url.username || url.password || url.port || !FACEBOOK_HOSTS.has(url.hostname.toLocaleLowerCase("en"))) return "";
    return url.href;
  } catch {
    return "";
  }
}

export function facebookAvatarUrlFromHtml(html) {
  for (const match of String(html || "").matchAll(/<meta\b([^>]*)>/giu)) {
    const attributes = metaAttributes(match[1]);
    const property = String(attributes.property || attributes.name || "").toLocaleLowerCase("en");
    const content = String(attributes.content || "").trim();
    if (["og:image", "og:image:secure_url"].includes(property) && isFacebookCdnImage(content)) return content;
  }
  return "";
}

function normalizedProfileName(value) {
  return String(value || "").replace(/\s*\|\s*Facebook\s*$/iu, "").normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("ru");
}

export function verifiedFacebookGraphAvatarUrl(html, profileUrl, name) {
  const expectedKey = facebookProfileKey(profileUrl);
  if (!expectedKey || !normalizedProfileName(name)) return "";
  let canonical = "";
  let title = "";
  for (const match of String(html || "").matchAll(/<meta\b([^>]*)>/giu)) {
    const { property, content } = metaAttributes(match[1]);
    if (property?.toLocaleLowerCase("en") === "og:url") canonical = content;
    if (property?.toLocaleLowerCase("en") === "og:title") title = content;
  }
  if (facebookProfileKey(canonical) !== expectedKey || normalizedProfileName(title) !== normalizedProfileName(name)) return "";
  return facebookAvatarUrlFromHtml(html);
}

export function socialProfileUrl(link) {
  try {
    const url = new URL(String(link?.url || "").trim());
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) return "";
    if (!SOCIAL_PROFILE_HOSTS.has(url.hostname.toLocaleLowerCase("en"))) return "";
    url.hash = "";
    return url.href;
  } catch {
    return "";
  }
}

export function socialAvatarUrlFromHtml(html, pageUrl) {
  for (const match of String(html || "").matchAll(/<meta\b([^>]*)>/giu)) {
    const attributes = metaAttributes(match[1]);
    const property = String(attributes.property || attributes.name || "").toLocaleLowerCase("en");
    if (!["og:image", "og:image:secure_url", "twitter:image", "twitter:image:src"].includes(property)) continue;
    try {
      const url = new URL(String(attributes.content || "").trim(), pageUrl);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) continue;
      return url.href;
    } catch {
      // Keep looking for another valid social preview.
    }
  }
  return "";
}

export function createContactSocialAvatarResolver({
  fetchHtml = fetchPublicHtml,
  fetchImage = fetchPublicImage,
} = {}) {
  return async function resolveContactSocialAvatar(links = []) {
    const candidates = links
      .map((link) => ({ link, profileUrl: socialProfileUrl(link) }))
      .filter(({ profileUrl }) => profileUrl);
    if (!candidates.length) throw avatarError("Добавьте ссылку на поддерживаемую соцсеть");

    let lastError;
    for (const { link, profileUrl } of candidates) {
      try {
        const { html, url } = await fetchHtml(profileUrl, { timeoutMs: 12_000, maxBytes: 1_000_000, maxRedirects: 3 });
        const facebookImage = FACEBOOK_HOSTS.has(new URL(profileUrl).hostname.toLocaleLowerCase("en"))
          ? facebookAvatarUrlFromHtml(html)
          : "";
        const avatarUrl = facebookImage || socialAvatarUrlFromHtml(html, url);
        if (!avatarUrl) throw avatarError();
        const image = await fetchImage(avatarUrl, { timeoutMs: 12_000, maxBytes: 8_000_000, maxRedirects: 3 });
        return {
          body: image.body,
          mimeType: image.mimeType,
          source: String(link.label || new URL(profileUrl).hostname).trim(),
        };
      } catch (error) {
        lastError = error;
      }
    }
    throw avatarError("Не удалось получить публичное фото из добавленных соцсетей", { cause: lastError });
  };
}

function createLimiter(limit) {
  let active = 0;
  const queue = [];
  const drain = () => {
    while (active < limit && queue.length) {
      const { task, resolve, reject } = queue.shift();
      active += 1;
      void Promise.resolve()
        .then(task)
        .then(resolve, reject)
        .finally(() => {
          active -= 1;
          drain();
        });
    }
  };
  return (task) => new Promise((resolve, reject) => {
    queue.push({ task, resolve, reject });
    drain();
  });
}

export function createContactAvatarLoader({
  fetchHtml = fetchPublicHtml,
  fetchImage = fetchPublicImage,
  resolvePhotoUrl = ({ html }) => facebookAvatarUrlFromHtml(html),
  concurrency = 8,
  maxEntries = 2048,
  ttlMs = 24 * 60 * 60 * 1_000,
  now = () => Date.now(),
} = {}) {
  const cache = new Map();
  const inFlight = new Map();
  const schedule = createLimiter(Math.max(1, concurrency));

  const cacheValue = (cacheKey, value) => {
    if (cache.size >= maxEntries) cache.delete(cache.keys().next().value);
    cache.set(cacheKey, { value, expiresAt: now() + ttlMs });
  };

  return async function loadContactAvatar(contact) {
    const profileUrl = facebookProfileUrl(contact);
    if (!profileUrl) throw avatarError();
    const cacheKey = `${contact.id}:${profileUrl}`;

    const cached = cache.get(cacheKey);
    if (cached && cached.expiresAt > now()) {
      cache.delete(cacheKey);
      cache.set(cacheKey, cached);
      return cached.value;
    }
    if (cached) cache.delete(cacheKey);
    if (inFlight.has(cacheKey)) return inFlight.get(cacheKey);

    const request = schedule(async () => {
      const { html } = await fetchHtml(profileUrl, { timeoutMs: 12_000, maxBytes: 1_000_000, maxRedirects: 3 });
      const avatarUrl = resolvePhotoUrl({ html, profileUrl, contact });
      if (!avatarUrl) throw avatarError();
      const image = await fetchImage(avatarUrl, { timeoutMs: 12_000, maxBytes: 3_000_000, maxRedirects: 2 });
      const value = {
        body: image.body,
        mimeType: image.mimeType,
        etag: `"${createHash("sha256").update(image.body).digest("base64url").slice(0, 32)}"`,
      };
      cacheValue(cacheKey, value);
      return value;
    });
    inFlight.set(cacheKey, request);
    try {
      return await request;
    } finally {
      if (inFlight.get(cacheKey) === request) inFlight.delete(cacheKey);
    }
  };
}

const loadRemoteContactAvatar = createContactAvatarLoader();
export const resolveContactSocialAvatar = createContactSocialAvatarResolver();

const loadRemoteFacebookGraphAvatar = createContactAvatarLoader({
  concurrency: 3,
  maxEntries: 128,
  resolvePhotoUrl: ({ html, profileUrl, contact }) => verifiedFacebookGraphAvatarUrl(html, profileUrl, contact.name),
});

export function loadFacebookGraphAvatar(node) {
  if (!facebookProfileKey(node.url)) throw avatarError();
  const url = new URL(node.url);
  url.protocol = "https:";
  url.hostname = "www.facebook.com";
  return loadRemoteFacebookGraphAvatar({ id: node.id, name: node.name, links: [{ label: "Facebook", url: url.href }] });
}

export async function loadContactAvatar(contact) {
  return loadRemoteContactAvatar(contact);
}
