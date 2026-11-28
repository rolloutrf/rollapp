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

  const handle = parts[0];
  if (!/^[a-z0-9_]{5,32}$/i.test(handle) || RESERVED_TELEGRAM_PATHS.has(handle.toLowerCase())) return "";
  return handle;
}

export function isTelegramChannelUrl(value) {
  return Boolean(telegramChannelHandle(value));
}

export function telegramChannelUrl(value) {
  const handle = telegramChannelHandle(value);
  return handle ? `https://t.me/${handle}` : "";
}
