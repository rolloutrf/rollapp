import assert from "node:assert/strict";
import test from "node:test";
import {
  isBookingPaymentQr, isBookingPaymentUrl, MAX_BOOKING_PAYMENT_URL_LENGTH,
  MAX_BOOKING_PRICE_RUB, MAX_BOOKING_QR_BYTES, normalizeBookingPayment,
} from "./booking-payment.js";

const link = "https://qr.nspk.ru/EXAMPLE?sum=50000&cur=RUB";
const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC";
const jpegPrefix = "data:image/jpeg;base64,";
const jpeg = jpegPrefix + "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAB//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8Af3//2Q==";

test("old and explicitly free bookings have no payment details", () => {
  const free = { priceRub: null, paymentUrl: null, paymentQr: null };
  assert.deepEqual(normalizeBookingPayment({}), free);
  assert.deepEqual(normalizeBookingPayment(free), free);
  assert.throws(() => normalizeBookingPayment({ paymentUrl: link }), /стоимость/);
  assert.throws(() => normalizeBookingPayment({ paymentQr: png }), /стоимость/);
});

test("paid bookings accept a bank link, QR image, or both, and enforce whole rouble limits", () => {
  assert.deepEqual(normalizeBookingPayment({ priceRub: 1, paymentUrl: " " + link + " " }), {
    priceRub: 1, paymentUrl: link, paymentQr: null,
  });
  assert.deepEqual(normalizeBookingPayment({ priceRub: MAX_BOOKING_PRICE_RUB, paymentQr: png }), {
    priceRub: MAX_BOOKING_PRICE_RUB, paymentUrl: null, paymentQr: png,
  });
  const both = { priceRub: 500, paymentQr: png, paymentUrl: link };
  assert.deepEqual(normalizeBookingPayment(both), both);
  assert.throws(() => normalizeBookingPayment({ priceRub: 500 }), /ссылку или QR/);
  for (const priceRub of [0, -1, 1.5, NaN, Infinity, "500", MAX_BOOKING_PRICE_RUB + 1]) {
    assert.throws(() => normalizeBookingPayment({ priceRub, paymentUrl: link }), /целую стоимость/);
  }
  assert.throws(() => normalizeBookingPayment({ ...both, paymentUrl: false }), /HTTPS/);
  assert.throws(() => normalizeBookingPayment({ ...both, paymentQr: false }), /PNG/);
});

test("bank link hostname checks reject spoofed origins and preserve bank-issued parameters", () => {
  for (const value of [link, "https://pay.vtb.ru/?order-id=x%2FY", "https://online.vtb.ru/transfer?token=x%2FY", "https://www.tbank.ru/cf/example"]) {
    assert.equal(isBookingPaymentUrl(value), true, value);
  }
  for (const value of [
    null, "https://", "http://qr.nspk.ru/id", "//qr.nspk.ru/id", "javascript:alert(1)",
    "https://vtb.ru", "https://qr.nspk.ru.example.com/id", "https://user:pass@vtb.ru/id",
    "https://vtb.ru@outside.example/id", "https://vtb.ru:8443/id", "https://127.0.0.1/id",
    "https://%76tb.ru/id", "https://vtb.ru\\@outside.example/id", "https://vtb.\nru/id",
    "https://vtb.ru/" + "x".repeat(MAX_BOOKING_PAYMENT_URL_LENGTH),
  ]) assert.equal(isBookingPaymentUrl(value), false, String(value));
});

test("QR images must have their declared raster signature, complete markers and bounded base64", () => {
  assert.equal(isBookingPaymentQr(png), true);
  assert.equal(isBookingPaymentQr(jpeg), true);
  assert.equal(isBookingPaymentQr(png.replace("image/png", "image/jpeg")), false);
  for (const value of [null, link, "data:image/svg+xml;base64,PHN2Zy8+", "data:image/png;base64,PHN2Zy8+",
    png.slice(0, -4), png + "\n", png.replace("base64,", "base64,==="), jpegPrefix + "===="]) {
    assert.equal(isBookingPaymentQr(value), false);
  }
  for (const size of [MAX_BOOKING_QR_BYTES, MAX_BOOKING_QR_BYTES + 1]) {
    const bytes = Buffer.alloc(size);
    bytes.set([0xff, 0xd8, 0xff]);
    bytes.set([0xff, 0xd9], size - 2);
    assert.equal(isBookingPaymentQr(jpegPrefix + bytes.toString("base64")), size === MAX_BOOKING_QR_BYTES);
  }
});
