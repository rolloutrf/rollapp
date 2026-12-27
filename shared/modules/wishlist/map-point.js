// Store the original input so coordinates remain editable in latitude, longitude order.
export function mapPointUrl(input) {
  const value = String(input ?? "").trim();
  if (!value || value.length > 2000) return null;
  const coords = /^(-?\d{1,3}(?:\.\d+)?)\s*[,;]\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(value);
  if (coords) {
    const lat = Number(coords[1]), lon = Number(coords[2]);
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return `https://yandex.ru/maps/?pt=${lon},${lat}&z=17`;
  }
  let url;
  try { url = new URL(value); } catch { return null; }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) return null;
  const host = url.hostname.replace(/^www\./, "");
  const maps = /^\/maps(?:\/|$)/.test(url.pathname);
  const yandex = /^(?:yandex\.(?:ru|com|kz|by)|ya\.ru)$/.test(host) && maps;
  const google = (["google.ru", "google.com"].includes(host) && maps) || host === "maps.app.goo.gl" || host === "maps.google.com";
  if (yandex || google || ["2gis.ru", "2gis.kz", "go.2gis.com", "maps.apple.com", "openstreetmap.org"].includes(host)) return url.href;
  return null;
}
