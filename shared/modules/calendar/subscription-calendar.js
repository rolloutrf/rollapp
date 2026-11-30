import { expandRecurringTasks } from "../planning/planning-recurrence.js";
import { addCalendarDays, shiftCalendarDate } from "./planning-calendar.js";

export const SUBSCRIPTION_CALENDAR_ID = "subscriptions";
export const SUBSCRIPTION_CALENDAR_TITLE = "Подписки";
export const SUBSCRIPTION_REMINDER_KIND = "calendar-subscription-reminder";
export const SUBSCRIPTION_REMINDER_MAX_DAYS = 30;
export const SUBSCRIPTION_REMINDER_TIME = "09:00";

export const SUBSCRIPTION_CALENDAR_COLUMNS = [
  { id: "active", title: "Активна", complete: false, collapsed: false },
];

const commonCurrencies = ["RUB", "USD", "EUR", "KZT", "BYN"];
export const SUBSCRIPTION_CURRENCIES = [...new Set([
  ...commonCurrencies, ...(Intl.supportedValuesOf?.("currency") ?? []),
])];
export const SUBSCRIPTION_MAX_MINOR = 999_999_999_999;

const currencyFormatters = new Map();
function currencyFormatter(currency) {
  if (!currencyFormatters.has(currency)) {
    currencyFormatters.set(currency, new Intl.NumberFormat("ru-RU", { style: "currency", currency }));
  }
  return currencyFormatters.get(currency);
}

const currencyDigits = (currency) => currencyFormatter(currency).resolvedOptions().maximumFractionDigits;
const minorScale = (currency) => 10n ** BigInt(currencyDigits(currency));

export function subscriptionAmountMinor(value, currency) {
  const match = /^([0-9]+)(?:[.,]([0-9]+))?$/.exec(value.trim());
  if (!match || !SUBSCRIPTION_CURRENCIES.includes(currency)) return null;
  const digits = currencyDigits(currency);
  const fraction = match[2] || "";
  if (fraction.length > digits) return null;
  const minor = Number(match[1] + fraction.padEnd(digits, "0"));
  return minor <= SUBSCRIPTION_MAX_MINOR ? minor : null;
}

export function subscriptionAmountInput({ amountMinor, currency }) {
  const digits = currencyDigits(currency);
  return String(amountMinor / 10 ** digits).replace(".", ",");
}

export function formatSubscriptionPrice({ amountMinor, currency }) {
  const formatter = currencyFormatter(currency);
  const digits = formatter.resolvedOptions().maximumFractionDigits;
  const scale = minorScale(currency);
  const minor = BigInt(amountMinor);
  const remainder = minor % scale;
  return formatter.formatToParts(minor / scale).map(({ type, value }) => {
    if (type === "fraction") return remainder ? String(remainder).padStart(digits, "0") : "";
    if (type === "decimal" && !remainder) return "";
    return value;
  }).join("");
}

export function subscriptionChargeTotals(charges) {
  const totals = new Map();
  let unpriced = 0;
  for (const { subscriptionPrice } of charges) {
    if (!subscriptionPrice) {
      unpriced += 1;
      continue;
    }
    const { currency, amountMinor } = subscriptionPrice;
    totals.set(currency, (totals.get(currency) ?? 0n) + BigInt(amountMinor));
  }
  return {
    amounts: Array.from(totals, ([currency, amountMinor]) => ({ currency, amountMinor }))
      .sort((a, b) => SUBSCRIPTION_CURRENCIES.indexOf(a.currency) - SUBSCRIPTION_CURRENCIES.indexOf(b.currency)),
    unpriced,
  };
}

export function subscriptionMonthTotals(tasks, date) {
  const first = `${date.slice(0, 7)}-01`;
  const last = addCalendarDays(shiftCalendarDate(first, "month", 1), -1);
  return subscriptionChargeTotals(expandRecurringTasks(tasks, first, last));
}

function rateFraction(rate) {
  const [coefficient, exponent = "0"] = String(rate).split("e");
  const [whole, fraction = ""] = coefficient.split(".");
  const coefficientInt = BigInt(whole + fraction);
  const places = fraction.length - Number(exponent);
  return places < 0 ? [coefficientInt * 10n ** BigInt(-places), 1n] : [coefficientInt, 10n ** BigInt(places)];
}

export function convertSubscriptionTotal(amounts, currency, quotes) {
  const quote = (code) => code === "USD" ? { rate: 1 } : quotes?.[code];
  const target = quote(currency);
  const missing = new Set();
  const dates = new Set();
  let numerator = 0n;
  let denominator = 1n;
  for (const price of amounts) {
    if (price.currency === currency) {
      numerator += price.amountMinor * denominator;
      continue;
    }
    if (price.amountMinor === 0n) continue;
    const original = quote(price.currency);
    if (!original) missing.add(price.currency);
    if (!target) missing.add(currency);
    if (!original || !target) continue;
    if (original.date) dates.add(original.date);
    if (target.date) dates.add(target.date);
    const [targetValue, targetUnit] = rateFraction(target.rate);
    const [sourceValue, sourceUnit] = rateFraction(original.rate);
    // USD quotes are units per dollar. Convert both currencies' minor units,
    // then round the combined total once in the selected currency.
    const converted = price.amountMinor * sourceUnit * targetValue * minorScale(currency);
    const divisor = minorScale(price.currency) * sourceValue * targetUnit;
    numerator = numerator * divisor + converted * denominator;
    denominator *= divisor;
  }
  const amountMinor = (2n * numerator + denominator) / (2n * denominator);
  return { price: missing.size ? null : { amountMinor, currency }, missing: [...missing], dates: [...dates].sort() };
}

export function subscriptionCalendarTaskError(task) {
  if (!task?.dueOn) return "Укажите дату следующего списания";
  if (!task.location) return "";
  try {
    const url = new URL(task.location);
    return ["http:", "https:"].includes(url.protocol) ? "" : "Ссылка на сервис должна начинаться с http:// или https://";
  } catch {
    return "Укажите полную ссылку на сервис";
  }
}
