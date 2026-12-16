const TELEGRAM_CHANNEL_HOSTS = new Set(["t.me", "telegram.me"]);
const RESERVED_TELEGRAM_PATHS = new Set([
  "addlist",
  "addstickers",
  "boost",
  "c",
  "contact",
  "faq",
  "invoice",
  "joinchat",
  "login",
  "proxy",
  "setlanguage",
  "share",
  "socks",
]);

function isTelegramHandle(value) {
  return typeof value === "string" && /^[a-z0-9_]{5,32}$/i.test(value)
    && !RESERVED_TELEGRAM_PATHS.has(value.toLowerCase());
}

export function telegramChannelHandle(value) {
  let url;
  try {
    url = value instanceof URL ? new URL(value.href) : new URL(String(value || ""));
  } catch {
    return "";
  }

  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) return "";
  const hostname = url.hostname.toLowerCase().replace(/^www\./, "");
  if (!TELEGRAM_CHANNEL_HOSTS.has(hostname)) return "";

  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0]?.toLowerCase() === "s") parts.shift();
  if (parts.length !== 1) return "";

  return isTelegramHandle(parts[0]) ? parts[0] : "";
}

export function isTelegramChannelUrl(value) {
  return Boolean(telegramChannelHandle(value));
}

export function telegramChannelUrl(value) {
  const handle = telegramChannelHandle(value);
  return handle ? `https://t.me/${handle}` : "";
}

// Telegram redirects this public, stable address to the channel's current photo.
export function telegramChannelAvatarUrl(handle) {
  return isTelegramHandle(handle) ? "https://t.me/i/userpic/320/" + handle.toLowerCase() + ".jpg" : "";
}

export function telegramChannelAvatarPath(handle) {
  return isTelegramHandle(handle) ? "/api/media/telegram-avatar/" + handle.toLowerCase() : "";
}

export function isTelegramAvatarCdnUrl(value) {
  try {
    const url = value instanceof URL ? value : new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port
      && /^(?:cdn\d*\.)?(?:telesco\.pe|cdn-telegram\.org)$/.test(url.hostname)
      && url.pathname.startsWith("/file/");
  } catch {
    return false;
  }
}

export function isTelegramChannelAvatarUrl(value) {
  if (isTelegramAvatarCdnUrl(value)) return true;
  try {
    const url = new URL(value);
    const handle = url.pathname.match(/^\/i\/userpic\/320\/([a-z0-9_]+)\.jpg$/i)?.[1];
    return url.origin === "https://t.me" && !url.username && !url.password && isTelegramHandle(handle);
  } catch {
    return false;
  }
}
