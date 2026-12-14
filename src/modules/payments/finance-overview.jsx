import { ControlBar } from "@/components/control-bar";
import { Spinner } from "@/components/ui/spinner";
import { formatRolls } from "../../../shared/modules/payments/rolls.js";

const balanceNumber = new Intl.NumberFormat("ru-RU");

export function FinanceBalanceAmount({ balance }) {
  return <strong className="finance-balance__amount wrap-anywhere font-heading font-semibold tabular-nums">
    {balanceNumber.format(balance)}
  </strong>;
}

export function FinanceBalance({ wallet, loading, certificatesEnabled = true, actions }) {
  const balances = wallet?.balances;
  const breakdown = balances ? [
    ["Подарочные карты", certificatesEnabled && balances.giftCards],
    ["В резерве для наград", balances.reservedRewards],
    ["В резерве за покупки", balances.reservedOrders],
    ["Ожидается от продаж", balances.pendingSales],
  ].filter(([, value]) => value && value !== "0") : [];

  return <section className="finance-balance grid min-w-0 gap-4" aria-label="Баланс роллов">
    {wallet ? <div className="min-w-0 text-center" aria-live="polite" aria-atomic="true" data-rolls-balance>
      <FinanceBalanceAmount balance={wallet.balance} />
    </div> : <div className="flex min-h-12 min-w-0 items-center justify-center gap-2 text-center text-muted-foreground" role="status" data-rolls-balance>
      {loading && <Spinner />}
      <span>{loading ? "Загружаем баланс…" : "Баланс недоступен"}</span>
    </div>}
    {actions && <ControlBar className="flex min-w-0 flex-col items-center gap-2" aria-label="Действия с роллами">{actions}</ControlBar>}
    {breakdown.length > 0 && <dl className="finance-balance__details grid min-w-0 gap-x-4 gap-y-3" aria-label="Роллы вне доступного баланса">
      {breakdown.map(([label, value]) => <div key={label} className="grid min-w-0 gap-1">
        <dt className="text-caption text-muted-foreground">{label}</dt>
        <dd className="wrap-anywhere font-medium tabular-nums">{formatRolls(BigInt(value))}</dd>
      </div>)}
    </dl>}
  </section>;
}
