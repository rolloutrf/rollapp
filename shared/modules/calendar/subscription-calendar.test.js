import assert from "node:assert/strict";
import { test } from "node:test";
import { convertSubscriptionTotal, formatSubscriptionPrice, subscriptionAmountInput, subscriptionAmountMinor, subscriptionMonthTotals } from "./subscription-calendar.js";

test("subscription amounts use the currency's precision and distinguish free from missing", () => {
  assert.equal(subscriptionAmountMinor(" 7,09 ", "EUR"), 709);
  assert.equal(subscriptionAmountMinor("0", "RUB"), 0);
  assert.equal(subscriptionAmountMinor("1000", "JPY"), 1000);
  assert.equal(subscriptionAmountMinor("3.125", "KWD"), 3125);
  for (const amount of ["", "-1", "1e5", "12345678901234", "10,001"]) {
    assert.equal(subscriptionAmountMinor(amount, "EUR"), null);
  }
  assert.equal(subscriptionAmountMinor("1.1", "JPY"), null);
  assert.equal(subscriptionAmountMinor("100", "ABC"), null);
  assert.equal(subscriptionAmountInput({ amountMinor: 799, currency: "EUR" }), "7,99");
  assert.match(formatSubscriptionPrice({ amountMinor: 1010n, currency: "EUR" }), /^10,10\s*€$/);
});

test("monthly totals count each billing occurrence in the selected month by currency", () => {
  const tasks = [
    { dueOn: "2026-12-27", recurrence: { frequency: "weekly", until: "2027-01-18" }, subscriptionPrice: { amountMinor: 199, currency: "EUR" } },
    { dueOn: "2027-01-04", subscriptionPrice: { amountMinor: 34500, currency: "RUB" } },
    { dueOn: "2027-01-31", subscriptionPrice: { amountMinor: 99, currency: "EUR" } },
    { dueOn: "2027-02-01", subscriptionPrice: { amountMinor: 9000, currency: "EUR" } },
    { dueOn: "2027-01-04" },
    { dueOn: "2027-01-04", archived: true, subscriptionPrice: { amountMinor: 100, currency: "RUB" } },
  ];
  assert.deepEqual(subscriptionMonthTotals(tasks, "2027-01-02"), {
    amounts: [{ amountMinor: 34500n, currency: "RUB" }, { amountMinor: 696n, currency: "EUR" }],
    unpriced: 1,
  });
});

test("monthly conversion uses USD cross-rates, minor units and a single final rounding", () => {
  const date = "2026-11-29";
  const quotes = { RUB: { rate: 100, date }, EUR: { rate: 0.8, date }, JPY: { rate: 160, date } };
  const amounts = [{ currency: "RUB", amountMinor: 50000n }, { currency: "EUR", amountMinor: 799n }];
  assert.deepEqual(convertSubscriptionTotal(amounts, "RUB", quotes), {
    price: { currency: "RUB", amountMinor: 149875n }, missing: [], dates: [date],
  });
  assert.deepEqual(convertSubscriptionTotal(amounts, "EUR", quotes).price, { currency: "EUR", amountMinor: 1199n });
  assert.deepEqual(convertSubscriptionTotal(amounts, "JPY", quotes).price, { currency: "JPY", amountMinor: 2398n });
  assert.deepEqual(convertSubscriptionTotal([{ currency: "JPY", amountMinor: 1n }], "RUB", quotes).price, { currency: "RUB", amountMinor: 63n });
  const halfCentQuotes = { EUR: { rate: 2, date }, RUB: { rate: 2, date } };
  const halfCents = [{ currency: "RUB", amountMinor: 1n }, { currency: "EUR", amountMinor: 1n }];
  assert.equal(convertSubscriptionTotal(halfCents, "USD", halfCentQuotes).price.amountMinor, 1n);
  assert.deepEqual(convertSubscriptionTotal(amounts, "RUB", { RUB: quotes.RUB }).missing, ["EUR"]);
  assert.equal(convertSubscriptionTotal(amounts, "RUB", null).price, null);
  assert.equal(convertSubscriptionTotal([{ currency: "RUB", amountMinor: 0n }], "EUR", null).price.amountMinor, 0n);
});
