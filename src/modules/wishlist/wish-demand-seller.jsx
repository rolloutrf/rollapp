import { useId, useRef, useState } from "react";
import { ControlBar } from "@/components/control-bar";
import { Drawer, DrawerBack, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from "@/components/form-surface";
import { PageActionButton } from "@/components/page-action-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PlanningDatePicker } from "@/modules/planning/planning-date-picker";
import { api } from "@/modules/runtime/api";
import { useAsync } from "@/modules/shell/use-async.jsx";
import { WISH_DEMAND_CATEGORIES, WISH_DEMAND_CITY } from "../../../shared/modules/wishlist/wish-demand.js";
import { formatEventDate } from "./wish-form-data.jsx";

const statusNames = {
  collecting: "Сбор подтверждений", awaiting: "Ожидает решения продавца", checkout: "Идёт оплата",
  closed: "Приём оплат закрыт", cancelled: "Партия отменена", expired: "Срок партии истёк",
};
const orderStatus = { paid: "Оплачен", fulfilled: "Выдан", refunded: "Возвращён" };

function BatchFieldSelect({ id, label, value, onChange, options, disabled }) {
  return <Field>
    <FieldLabel htmlFor={id}>{label}</FieldLabel>
    <Select value={value || null} items={options} disabled={disabled} onValueChange={onChange}>
      <SelectTrigger id={id} className="w-full"><SelectValue placeholder="Выберите" /></SelectTrigger>
      <SelectContent>{options.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
    </Select>
  </Field>;
}

function BatchForm({ items, busy, onClose, onSave }) {
  const id = useId();
  const [form, setForm] = useState({
    itemId: "", category: "", pickup: "", priceRolls: "", minimum: "", capacity: "",
    confirmOn: "", payOn: "", deliveryOn: "",
  });
  const request = useRef(null);
  const set = (key, value) => setForm(current => ({ ...current, [key]: value }));
  function save(event) {
    event.preventDefault();
    const signature = JSON.stringify(form);
    if (request.current?.signature !== signature) request.current = { signature, id: crypto.randomUUID() };
    onSave({ ...form, id: request.current.id, priceRolls: Number(form.priceRolls), minimum: Number(form.minimum), capacity: Number(form.capacity) });
  }
  return <form className="grid gap-4 border-t pt-4" onSubmit={save} aria-label="Новая партия">
    <FieldGroup>
      <BatchFieldSelect id={`${id}-item`} label="Товар витрины" value={form.itemId} onChange={value => set("itemId", value || "")}
        options={items.map(item => ({ value: item.id, label: item.title }))} disabled={busy} />
      <BatchFieldSelect id={`${id}-category`} label="Категория" value={form.category} onChange={value => set("category", value || "")}
        options={Object.entries(WISH_DEMAND_CATEGORIES).map(([value, label]) => ({ value, label }))} disabled={busy} />
      <Field>
        <FieldLabel htmlFor={`${id}-pickup`}>Адрес и условия выдачи</FieldLabel>
        <Input id={`${id}-pickup`} value={form.pickup} onChange={event => set("pickup", event.target.value)}
          required maxLength={120} disabled={busy} />
      </Field>
      {[["priceRolls", "Цена за единицу с учётом выдачи, роллы"], ["minimum", "Минимум для открытия оплаты"], ["capacity", "Вместимость партии"]].map(([key, label]) => <Field key={key}>
        <FieldLabel htmlFor={`${id}-${key}`}>{label}</FieldLabel>
        <Input id={`${id}-${key}`} required inputMode="numeric" pattern="[0-9]+" disabled={busy}
          value={form[key]} onChange={event => set(key, event.target.value)} />
      </Field>)}
      {[["confirmOn", "Последний день подтверждений"], ["payOn", "Последний день оплаты"], ["deliveryOn", "День выдачи"]].map(([key, label]) => <Field key={key}>
        <FieldLabel htmlFor={`${id}-${key}`}>{label}</FieldLabel>
        <PlanningDatePicker id={`${id}-${key}`} label={label} disabled={busy} value={form[key]} onChange={value => set(key, value)} />
      </Field>)}
    </FieldGroup>
    <ControlBar className="flex-wrap gap-2">
      <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Отмена</Button>
      <Button type="submit" disabled={busy || !form.itemId || !form.category || !form.confirmOn || !form.payOn || !form.deliveryOn}>Опубликовать партию</Button>
    </ControlBar>
  </form>;
}

function SellerBatch({ batch, busy, onCommand }) {
  const [confirm, setConfirm] = useState(null);
  return <article className="grid min-w-0 gap-2 border-t pt-3">
    <h3 className="wrap-anywhere font-semibold">{batch.title} · {statusNames[batch.status]}</h3>
    <p className="wrap-anywhere">Выдача {formatEventDate(batch.deliveryOn)}, {batch.pickup}. {batch.priceRolls.toLocaleString("ru-RU")} роллов за единицу.</p>
    <p>Подтверждения на {batch.readyUnits} из {batch.capacity} ед. Минимум {batch.minimum} ед.</p>
    {confirm ? <div className="grid gap-2">
      <p role="status">{confirm === "cancel" ? "Закрыть партию для всех участников?" : "Открыть оплату для участников с подтверждением?"}</p>
      <ControlBar className="flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirm(null)}>Назад</Button>
        <Button type="button" variant={confirm === "cancel" ? "destructive" : "default"} disabled={busy}
          onClick={async () => { if (await onCommand({ action: confirm })) setConfirm(null); }}>Подтвердить</Button>
      </ControlBar>
    </div> : ["collecting", "awaiting"].includes(batch.status) && <ControlBar className="flex-wrap gap-2">
      {batch.status === "awaiting" && <Button type="button" disabled={busy || batch.readyUnits < batch.minimum} onClick={() => setConfirm("open")}>Открыть оплату</Button>}
      <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirm("cancel")}>Отменить партию</Button>
    </ControlBar>}
    {batch.orders.map(order => <div key={order.id} className="grid min-w-0 gap-2 border-t pt-2">
      <p className="wrap-anywhere">{orderStatus[order.status]} · {order.quantity} ед. · заказ {order.orderId}</p>
      {order.status === "paid" && order.canFulfill && <ControlBar className="justify-start">
        <Button type="button" variant="secondary" disabled={busy} onClick={() => void onCommand({ action: "fulfill", commitmentId: order.id })}>Отметить выдачу</Button>
      </ControlBar>}
    </div>)}
  </article>;
}

export function WishDemandSeller({ items, onClose }) {
  const { data, error, loading, reload } = useAsync(() => api.get("/wish-demand/seller"), []);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const lock = useRef(false);
  const liveItems = items.filter(item => item.active);

  async function mutate(url, payload, after) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setActionError("");
    try {
      await api.post(url, payload);
      after?.();
      await reload({ background: true }).catch(() => {});
      return true;
    } catch (cause) {
      setActionError(cause.message || "Не удалось выполнить действие");
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return <Drawer open disablePointerDismissal={busy} onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DrawerContent className="rollapp-body app-drawer--form">
      <DrawerHeader className="pr-16 text-left!">
        <DrawerTitle>Спрос и партии</DrawerTitle>
        <DrawerDescription>{WISH_DEMAND_CITY} · выдача товара · оплата в роллах</DrawerDescription>
      </DrawerHeader>
      <div className="absolute top-2 right-2 z-10"><DrawerBack disabled={busy} /></div>
      <div className="app-drawer-body flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
        {loading && <p role="status">Загружаем сводку и партии…</p>}
        {error && <Alert variant="destructive"><AlertDescription>Не удалось загрузить сводку и партии.</AlertDescription>
          <Button type="button" variant="outline" onClick={() => { void reload().catch(() => {}); }}>Повторить</Button>
        </Alert>}
        {actionError && <Alert variant="destructive"><AlertDescription>{actionError}</AlertDescription></Alert>}
        {data && <>
          <section aria-label="Сводка спроса" className="grid gap-2">
            <h2 className="text-xl font-semibold">Сводка спроса</h2>
            <p className="text-muted-foreground">Категория, диапазон количества и месяц получения. Выпуск на следующий месяц доступен с 20-го числа.</p>
            {data.edition?.cells?.length ? <ul className="grid gap-1" aria-label="Спрос по категориям">
              {data.edition.cells.map(cell => <li key={cell.category}>{WISH_DEMAND_CATEGORIES[cell.category]} · {cell.quantityFrom}–{cell.quantityFrom + 9} ед.</li>)}
            </ul> : <p>Данных для сводки пока мало.</p>}
            {data.edition && <p className="text-muted-foreground">Месяц получения · {new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(data.edition.period))}</p>}
            {data.canPublish && <div><PageActionButton type="button" variant="outline" disabled={busy}
              onClick={() => void mutate("/wish-demand/edition", {})}>Показать выпуск</PageActionButton></div>}
          </section>
          <section aria-label="Мои партии" className="grid gap-3">
            <h2 className="text-xl font-semibold">Мои партии</h2>
            {!data.batches.length && <p>Партий пока нет.</p>}
            {!liveItems.length && <p>Чтобы опубликовать партию, добавьте активный товар на опубликованную витрину.</p>}
            {liveItems.length > 0 && !creating && <div><PageActionButton type="button" disabled={busy} onClick={() => setCreating(true)}>Создать партию</PageActionButton></div>}
            {creating && <BatchForm items={liveItems} busy={busy} onClose={() => setCreating(false)}
              onSave={payload => void mutate("/wish-demand/seller", payload, () => setCreating(false))} />}
            {data.batches.map(batch => <SellerBatch key={batch.id} batch={batch} busy={busy}
              onCommand={payload => mutate(`/wish-demand/seller/${batch.id}`, payload)} />)}
          </section>
        </>}
      </div>
      <DrawerFooter onBack={onClose} />
    </DrawerContent>
  </Drawer>;
}
