import { formatSubscriptionPrice, subscriptionChargeTotals } from "../../../shared/modules/calendar/subscription-calendar.js";

export function subscriptionTotalsLabel({ amounts, unpriced }) {
  return [
    ...amounts.map(formatSubscriptionPrice),
    ...(unpriced ? [`Без суммы: ${unpriced}`] : []),
  ].join(" · ");
}

export function SubscriptionTotals({ label, totals, className }) {
  const { amounts, unpriced } = totals;
  return <div className={className}>
    <span className="schedule-caption">{label}</span>
    {amounts.map((price) => <strong className="tabular-nums" key={price.currency}>{formatSubscriptionPrice(price)}</strong>)}
    {unpriced > 0 && <span className="schedule-caption">Без суммы: {unpriced}</span>}
    {!amounts.length && !unpriced && <span className="schedule-caption">Нет списаний</span>}
  </div>;
}

export function SubscriptionDayCellAmounts({ totals }) {
  const { amounts, unpriced } = totals;
  if (!amounts.length && !unpriced) return null;
  const displayed = amounts.length <= 2 ? amounts : amounts.slice(0, 1);
  return <span className="schedule-subscription-cell-amount" aria-hidden="true">
    {displayed.map((price) => <span key={price.currency}>{formatSubscriptionPrice(price)}</span>)}
    {amounts.length > displayed.length && <span>+{amounts.length - displayed.length} вал.</span>}
    {!amounts.length && <span>Без суммы</span>}
  </span>;
}

export function SubscriptionDayTotals({ tasks, className }) {
  return <SubscriptionTotals label="За день" totals={subscriptionChargeTotals(tasks)} className={className} />;
}
