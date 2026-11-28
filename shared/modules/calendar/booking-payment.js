export const MAX_BOOKING_PRICE_RUB = 1_000_000;
export const MAX_BOOKING_QR_BYTES = 256 * 1024;
export const MAX_BOOKING_PAYMENT_URL_LENGTH = 2048;

const paymentHosts = new Set([
  "qr.nspk.ru", "multiqr.ru", "platiqr.ru",
  "vtb.ru", "www.vtb.ru", "online.vtb.ru", "pay.vtb.ru",
  "tbank.ru", "www.tbank.ru", "tinkoff.ru", "www.tinkoff.ru",
  "messenger.online.sberbank.ru", "online.sberbank.ru",
]);

export function isBookingPaymentUrl(value) {
  if (typeof value !== "string" || value.length > MAX_BOOKING_PAYMENT_URL_LENGTH) return false;
  // Only literal bank hostnames are accepted. Keep the original, possibly signed path and query.
  if (!/^https:\/\/[a-z\d.-]+(?::443)?(?:[/?#]|$)/i.test(value) || /[\s\\\u0000-\u001f\u007f]/u.test(value)) return false;
  try {
    const url = new URL(value);
    return paymentHosts.has(url.hostname) && (url.pathname !== "/" || Boolean(url.search || url.hash));
  } catch {
    return false;
  }
}

const pngPrefix = "data:image/png;base64,";
const jpegPrefix = "data:image/jpeg;base64,";
const maxBase64Length = Math.ceil(MAX_BOOKING_QR_BYTES / 3) * 4;

export function isBookingPaymentQr(value) {
  if (typeof value !== "string" || value.length > jpegPrefix.length + maxBase64Length) return false;
  const png = value.startsWith(pngPrefix);
  if (!png && !value.startsWith(jpegPrefix)) return false;
  const base64 = value.slice(png ? pngPrefix.length : jpegPrefix.length);
  if (base64.length % 4 || /[^A-Za-z\d+/=]/.test(base64)) return false;
  try {
    const bytes = atob(base64);
    if (bytes.length > MAX_BOOKING_QR_BYTES) return false;
    if (png) {
      return bytes.startsWith("\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR")
        && bytes.endsWith("\x00\x00\x00\x00IEND\xae\x42\x60\x82");
    }
    return bytes.startsWith("\xff\xd8\xff") && bytes.endsWith("\xff\xd9");
  } catch {
    return false;
  }
}

export function normalizeBookingPayment({ priceRub = null, paymentUrl = null, paymentQr = null } = {}) {
  const url = typeof paymentUrl === "string" ? paymentUrl.trim() || null : paymentUrl;
  const qr = paymentQr === "" ? null : paymentQr;
  if (priceRub === null) {
    if (url !== null || qr !== null) throw new TypeError("Укажите стоимость встречи, чтобы добавить реквизиты.");
    return { priceRub: null, paymentUrl: null, paymentQr: null };
  }
  if (!Number.isInteger(priceRub) || priceRub < 1 || priceRub > MAX_BOOKING_PRICE_RUB) {
    throw new TypeError("Укажите целую стоимость от 1 до 1 000 000 ₽.");
  }
  if (url === null && qr === null) throw new TypeError("Добавьте банковскую ссылку или QR-код для перевода.");
  if (url !== null && !isBookingPaymentUrl(url)) {
    throw new TypeError("Используйте HTTPS-ссылку для перевода из приложения поддерживаемого банка или загрузите QR-код.");
  }
  if (qr !== null && !isBookingPaymentQr(qr)) {
    throw new TypeError("Загрузите QR-код в формате PNG или JPEG размером до 256 КБ.");
  }
  return { priceRub, paymentUrl: url, paymentQr: qr };
}
