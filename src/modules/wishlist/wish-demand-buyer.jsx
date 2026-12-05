import { useId, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ControlBar } from "@/components/control-bar";
import { formatEventDate } from "./wish-form-data.jsx";
import { api } from "@/modules/runtime/api";
import { useAsync } from "@/modules/shell/use-async.jsx";

const statusNames = {
  ready: "Готовность подтверждена", paid: "Заказ оплачен", fulfilled: "Заказ выдан",
  cancelled: "Подтверждение отменено", refunded: "Оформлен возврат",
};

export function WishDemandBuyer({ needId, parentBusy }) {
  const titleId = useId();
  const { data, error, loading, reload } = useAsync(() => api.get(`/wish-demand/buyer/${needId}`), [needId]);
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const lock = useRef(false);

  async function submit() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setActionError("");
    try {
      await api.post(`/wish-demand/buyer/${pending.batchId}`, pending.payload);
      setPending(null);
      await reload({ background: true }).catch(() => {});
    } catch (cause) {
      setActionError(cause.message || "Не удалось выполнить действие");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return <section className="grid gap-3" aria-labelledby={titleId}>
    <h2 className="text-xl font-semibold" id={titleId}>Партии по этой потребности</h2>
    {loading && <p role="status">Загружаем партии…</p>}
    {error && <Alert variant="destructive"><AlertDescription>Не удалось загрузить партии.</AlertDescription>
      <Button variant="outline" type="button" onClick={() => { void reload().catch(() => {}); }}>Повторить</Button>
    </Alert>}
    {data?.batches.length === 0 && <p className="text-muted-foreground">Подходящих партий пока нет.</p>}
    {data?.batches.map(batch => {
      const entry = batch.commitment;
      const active = entry && entry.status !== "cancelled";
      const inProgress = entry?.status === "ready" && ["collecting", "awaiting", "checkout"].includes(batch.status);
      const total = (active ? entry.quantity : data.quantity) * batch.priceRolls;
      const command = !active && batch.status === "collecting" ? { action: "ready", needId, quantity: data.quantity }
        : entry?.status === "ready" && batch.status === "checkout" ? { action: "pay", commitmentId: entry.id, totalRolls: total } : null;
      const label = command?.action === "pay" ? "Оплатить заказ" : "Подтвердить готовность";
      const selected = pending?.batchId === batch.id;
      const prompt = pending?.payload.action === "pay"
        ? `Подтвердите списание ${total.toLocaleString("ru-RU")} роллов. Продавец получит заказ на ${entry?.quantity} ед.`
        : pending?.payload.action === "cancel" ? "Подтвердите освобождение места в партии."
          : "Подтвердите количество по сохранённому плану. Оплату можно будет сделать отдельно после открытия продавцом.";
      return <article className="grid min-w-0 gap-2 border-t pt-3" key={batch.id}>
        <h3 className="wrap-anywhere font-semibold">{batch.title} · {batch.business.name}</h3>
        <p className="wrap-anywhere">Получение {formatEventDate(batch.deliveryOn)}, {batch.pickup}. {active ? entry.quantity : data.quantity} ед. · {total.toLocaleString("ru-RU")} роллов.</p>
        <p className="text-muted-foreground">
          {inProgress || entry?.status !== "ready" ? statusNames[entry?.status] : "Подтверждение больше не действует"}
          {!entry && `Приём до ${formatEventDate(batch.confirmOn)} включительно.`}
          {batch.status === "checkout" && entry?.status === "ready" && ` Оплата до ${formatEventDate(batch.payOn)} включительно.`}
        </p>
        {entry?.orderId && <p className="wrap-anywhere text-muted-foreground">Заказ {entry.orderId}</p>}
        {selected ? <div className="grid gap-2">
          <p role="status">{prompt}</p>
          {actionError && <Alert variant="destructive"><AlertDescription>{actionError}</AlertDescription></Alert>}
          <ControlBar className="flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => setPending(null)}>Назад</Button>
            <Button type="button" disabled={busy || parentBusy} onClick={submit}>Подтвердить</Button>
          </ControlBar>
        </div> : (command || inProgress) && <ControlBar className="flex-wrap gap-2">
          {command && <Button type="button" disabled={parentBusy || Boolean(pending)} onClick={() => { setActionError(""); setPending({ batchId: batch.id, payload: command }); }}>{label}</Button>}
          {inProgress && <Button type="button" variant="outline" disabled={parentBusy || Boolean(pending)}
            onClick={() => { setActionError(""); setPending({ batchId: batch.id, payload: { action: "cancel", commitmentId: entry.id } }); }}>Отменить готовность</Button>}
        </ControlBar>}
      </article>;
    })}
  </section>;
}
