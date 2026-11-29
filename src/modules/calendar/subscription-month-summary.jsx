import { useEffect, useId, useState } from "react";
import { FieldLabel } from "@/components/ui/field";
import { useSession } from "@/modules/auth/session.jsx";
import { api } from "@/modules/runtime/api.js";
import { dateFromKey } from "../../../shared/modules/calendar/planning-calendar.js";
import { convertSubscriptionTotal, formatSubscriptionPrice, SUBSCRIPTION_CURRENCIES } from "../../../shared/modules/calendar/subscription-calendar.js";
import { SubscriptionCurrencySelect } from "./subscription-currency-select.jsx";

const rateDate = new Intl.DateTimeFormat("ru-RU");
const formatRateDate = (date) => rateDate.format(dateFromKey(date));
const defaultCurrency = "RUB";

function useSubscriptionRates(needed) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!needed) return;
    const controller = new AbortController();
    let refreshAt = 0;
    let pending = false;
    const refresh = async () => {
      if (document.hidden || pending || Date.now() < refreshAt) return;
      pending = true;
      try {
        const data = await api.get("/planning/subscriptions/exchange-rates", { signal: controller.signal });
        if (!controller.signal.aborted) setResult(data);
        refreshAt = Date.now() + (data.stale ? 60_000 : 3_600_000);
      } catch {
        if (!controller.signal.aborted) setResult({ unavailable: true });
        refreshAt = Date.now() + 60_000;
      } finally {
        pending = false;
      }
    };
    void refresh();
    const timer = setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [needed]);
  return result;
}

function storedCurrency(key) {
  try {
    const value = key && window.localStorage.getItem(key);
    return SUBSCRIPTION_CURRENCIES.includes(value) ? value : defaultCurrency;
  } catch { return defaultCurrency; }
}

function MonthTotal({ label, totals, accountId }) {
  const currencyId = useId();
  const key = accountId ? `rollapp:subscription-currency:${accountId}` : "";
  const [currency, setCurrency] = useState(() => storedCurrency(key));
  const { amounts, unpriced } = totals;
  const needsRates = amounts.some((price) => price.currency !== currency && price.amountMinor > 0n);
  const rates = useSubscriptionRates(needsRates);
  const { price, missing, dates } = convertSubscriptionTotal(amounts, currency, rates?.quotes);
  const changeCurrency = (value) => {
    setCurrency(value);
    try { if (key) window.localStorage.setItem(key, value); } catch { /* Browser storage may be unavailable. */ }
  };
  return <div className="schedule-subscription-month">
    <div className="schedule-subscription-month__amount" role="status">
      <span className="schedule-caption">{label}</span>
      <div className="schedule-subscription-totals">
        {amounts.length > 0 && price && <strong className="tabular-nums" data-subscription-month-total>
          {dates.length > 0 && "≈ "}{formatSubscriptionPrice(price)}
        </strong>}
        {amounts.length > 0 && !price && amounts.map((amount) => <strong className="tabular-nums" key={amount.currency}>{formatSubscriptionPrice(amount)}</strong>)}
        {!amounts.length && !unpriced && <span className="schedule-caption">Нет списаний</span>}
        {unpriced > 0 && <span className="schedule-caption">Без суммы: {unpriced}</span>}
      </div>
      {dates.length > 0 && price && <span className="schedule-caption">
        {rates?.stale ? "Последний доступный курс" : "Справочный курс"}{" "}
        {formatRateDate(dates[0])}{dates.length > 1 && ` — ${formatRateDate(dates.at(-1))}`}
        {" · "}<a className="underline underline-offset-4" href="https://frankfurter.dev/" target="_blank" rel="noreferrer">Frankfurter</a>
      </span>}
      {!price && <span className="schedule-caption">
        {!rates ? "Загружаем курсы…" : rates.unavailable ? "Курсы валют временно недоступны" : `Нет курса: ${missing.join(", ")}`}
      </span>}
    </div>
    <div className="schedule-subscription-currency">
      <FieldLabel htmlFor={currencyId}>Основная валюта</FieldLabel>
      <SubscriptionCurrencySelect id={currencyId} value={currency} onChange={changeCurrency} />
    </div>
  </div>;
}

export function SubscriptionMonthSummary(props) {
  const accountId = useSession()?.user?.id;
  return <MonthTotal key={accountId ?? ""} accountId={accountId} {...props} />;
}
