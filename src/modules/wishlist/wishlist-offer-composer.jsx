import { useId, useRef, useState } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import { durations } from "@/components/personal-offers";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Drawer, DrawerBack, DrawerBody, DrawerClose, DrawerContent, DrawerFooter, DrawerSectionHeader } from "@/components/form-surface";
import { useIsMobile } from "@/hooks/use-mobile";
import { fulfillmentLabel } from "@/modules/checkout/personal-offer-operation.jsx";
import { api } from "@/modules/runtime/api.js";
import { WISHLIST_OFFER_ADDON_LIMIT, WISHLIST_OFFER_RECIPIENT_LIMIT } from "../../../shared/modules/wishlist/wishlist-business.js";
import { useWishlistOfferBuyers, useWishlistOfferOptions } from "./wishlist-offer-options.js";

export function listingItemType(item, space) {
  return item?.offerConfiguration?.itemType || (space === "products" ? "product" : "service");
}

function OptionsStatus({ result, loading }) {
  if (result.error) return <Alert variant="destructive">
    <AlertDescription>{result.error}</AlertDescription>
    <Button type="button" variant="outline" onClick={result.retry}>Повторить загрузку</Button>
  </Alert>;
  return !result.data && <p role="status">{loading}</p>;
}

export function WishlistOfferAddonFields({ label, items, selected, onChange, disabled }) {
  const prefix = useId();
  return <FieldSet>
    <FieldLegend>{label}</FieldLegend>
    {items.map((item, index) => {
      const checked = selected.includes(item.id);
      const field = `${prefix}-${index}`;
      return <Field key={item.id} orientation="horizontal">
        <Checkbox id={field} checked={checked} disabled={disabled || (!checked && selected.length >= WISHLIST_OFFER_ADDON_LIMIT)}
          onCheckedChange={value => onChange(value ? [...selected, item.id] : selected.filter(id => id !== item.id))} />
        <FieldLabel htmlFor={field} className="min-h-12 cursor-pointer wrap-anywhere">
          {item.title}
          <span className="text-muted-foreground">
            {listingItemType(item, item.space ?? "products") === "service" ? "Услуга" : "Товар"}
            {!item.active && " · Не опубликовано"}
          </span>
        </FieldLabel>
      </Field>;
    })}
  </FieldSet>;
}

function OfferRecipients({ space, recipients, onChange, disabled }) {
  const prefix = useId();
  const [search, setSearch] = useState("");
  const result = useWishlistOfferBuyers(space, search);
  const buyers = result.data?.buyers ?? [];
  const people = [...new Map([...buyers, ...recipients].map(buyer => [buyer.id, buyer])).values()];
  const renderBuyer = buyer => {
    const checked = recipients.some(recipient => recipient.id === buyer.id);
    const field = `${prefix}-${buyer.id}`;
    return <Field key={buyer.id} orientation="horizontal">
      <Checkbox id={field} checked={checked} disabled={disabled || (!checked && recipients.length >= WISHLIST_OFFER_RECIPIENT_LIMIT)}
        onCheckedChange={value => onChange(value ? [...recipients, buyer] : recipients.filter(recipient => recipient.id !== buyer.id))} />
      <FieldLabel htmlFor={field} className="min-h-12 cursor-pointer wrap-anywhere">{buyer.name} · @{buyer.username}</FieldLabel>
    </Field>;
  };
  return <FieldSet>
    <FieldLegend>Получатели</FieldLegend>
    <Field>
      <FieldLabel htmlFor={`${prefix}-search`}>Поиск покупателей</FieldLabel>
      <Input id={`${prefix}-search`} value={search} onChange={event => setSearch(event.target.value)} disabled={disabled} />
    </Field>
    {people.length > 0 && <div role="group" aria-label="Покупатели, которые открыли доступ">{people.map(renderBuyer)}</div>}
    <OptionsStatus result={result} loading="Загружаем покупателей…" />
    {result.data && buyers.length === 0 && <p>{search.trim() ? "Покупатели не найдены." : "Здесь появятся покупатели, которые откроют вам доступ к желаниям."}</p>}
  </FieldSet>;
}

function BuyerWishes({ space, buyerId, value, onChange, disabled }) {
  const fieldId = useId();
  const result = useWishlistOfferOptions(`/wishlist-business/${space}/buyers/${encodeURIComponent(buyerId)}/wishes`);
  if (!result.data) return <OptionsStatus result={result} loading="Загружаем желания…" />;
  const { wishes } = result.data;
  if (!wishes.length) return <p>Открытых желаний в этом разделе пока нет. Можно отправить общее предложение.</p>;
  const selected = wishes.find(entry => entry.id === value);
  return <Field>
    <FieldLabel htmlFor={fieldId}>Желание покупателя</FieldLabel>
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={fieldId} className="w-full">
        <SelectValue>{() => selected?.title || "Общее предложение"}</SelectValue>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        <SelectItem value="">Общее предложение</SelectItem>
        {wishes.map(entry => <SelectItem key={entry.id} value={entry.id}>{entry.title}</SelectItem>)}
      </SelectContent>
    </Select>
    {selected?.description && <p className="whitespace-pre-wrap wrap-anywhere">{selected.description}</p>}
  </Field>;
}

export function WishlistOfferComposer({ space, item: fixedItem, items: shopItems, recipient, wish, returnFocus, onClose }) {
  const prefix = useId();
  const isMobile = useIsMobile();
  const heading = useRef(null);
  const lock = useRef(false);
  const pending = useRef(null);
  const catalog = useWishlistOfferOptions(shopItems ? null : `/wishlist-business/${space}/page`);
  const items = (shopItems ?? catalog.data?.items ?? []).filter(item => item.active);
  const [itemId, setItemId] = useState(fixedItem?.id ?? "");
  const item = items.find(item => item.id === itemId);
  const suggested = item?.offerConfiguration?.addonIds ?? [];
  const choices = suggested.map(id => items.find(entry => entry.id === id)).filter(Boolean);
  const [selectedAddons, setSelectedAddons] = useState(null);
  const addons = selectedAddons ?? choices.map(entry => entry.id);
  const [recipients, setRecipients] = useState(() => recipient ? [recipient] : []);
  const [selectedWishId, setSelectedWishId] = useState("");
  const [price, setPrice] = useState("");
  const [fulfillment, setFulfillment] = useState("");
  const [duration, setDuration] = useState("24");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(true);
  const singleRecipient = recipients.length === 1 ? recipients[0] : null;
  const wishId = wish?.id || (singleRecipient && selectedWishId);
  const priceRolls = Number(price);
  const valid = item?.active && recipients.length && fulfillment.trim() && Number.isInteger(priceRolls) && priceRolls >= 1 && priceRolls <= 1_000_000;
  const close = () => { if (!lock.current) setOpen(false); };
  const submit = async event => {
    event.preventDefault();
    if (!valid || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    const terms = {
      recipientIds: recipients.map(person => person.id),
      priceRolls, fulfillmentTerms: fulfillment.trim(), durationHours: Number(duration),
      addonIds: choices.filter(entry => addons.includes(entry.id)).map(entry => entry.id),
      ...(wishId && { wishId }),
    };
    const signature = JSON.stringify([item.id, terms]);
    if (pending.current?.signature !== signature) {
      pending.current = { signature, body: { ...terms, idempotencyKey: crypto.randomUUID() } };
    }
    try {
      const result = await api.post(`/wishlist-business/${space}/items/${encodeURIComponent(item.id)}/targeted-offers`, pending.current.body,
        { signal: AbortSignal.timeout(25_000) });
      if (!result.sent || result.count !== recipients.length) throw new Error("Сервер не подтвердил отправку. Повторите запрос.");
      toast.success(result.alreadySent ? "Предложение уже отправлено" : result.count > 1 ? `Предложение отправлено ${result.count} получателям` : "Предложение отправлено");
      setOpen(false);
    } catch (failure) {
      setError(failure.message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const updateRecipients = next => {
    setRecipients(next);
    setSelectedWishId("");
  };
  const itemType = listingItemType(item, space);
  const afterClose = () => {
    if (isMobile) {
      const opener = returnFocus?.();
      if (opener?.isConnected && !opener.closest("[inert]")) opener.focus({ preventScroll: true });
    }
    onClose();
  };
  return <Drawer open={open} onOpenChange={(next, details) => {
    if (next) return;
    if (lock.current) details?.cancel();
    close();
  }} onAfterClose={afterClose}>
    <DrawerContent className="app-drawer--form rollapp-body" initialFocus={heading} finalFocus={returnFocus} aria-label="Сделать предложение">
      <DrawerSectionHeader title="Сделать предложение" titleRef={heading}
        startAction={<DrawerBack disabled={busy} />}
        endAction={<DrawerClose render={<Button type="button" variant="ghost" size="icon" disabled={busy} />} aria-label="Закрыть"><X aria-hidden="true" /></DrawerClose>} />
      <form className="form-surface flex min-h-0 min-w-0 flex-1 flex-col" onSubmit={submit}>
        <DrawerBody className="grid gap-4">
          {recipient && <p className="wrap-anywhere"><strong>Получатель</strong> · {recipient.name} · @{recipient.username}</p>}
          {wish && <p className="wrap-anywhere"><strong>Желание</strong> · {wish.title}</p>}
          {!shopItems && <OptionsStatus result={catalog} loading="Загружаем вашу витрину…" />}
          {!fixedItem && <>
            {catalog.data && (items.length ? <Field>
              <FieldLabel htmlFor={`${prefix}-item`}>Позиция с вашей витрины</FieldLabel>
              <Select value={itemId} onValueChange={id => { setItemId(id); setSelectedAddons(null); }} disabled={busy}>
                <SelectTrigger id={`${prefix}-item`} className="w-full"><SelectValue>{() => item?.title || "Выберите позицию"}</SelectValue></SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  {items.map(entry => <SelectItem key={entry.id} value={entry.id}>{entry.title}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field> : <p>В этом разделе вашей витрины пока нет опубликованных позиций.</p>)}
          </>}
          {fixedItem && <p className="wrap-anywhere"><strong>{fixedItem.title}</strong></p>}
          {fixedItem && (shopItems || catalog.data) && !item && <p>Позиция больше не опубликована.</p>}
          {item?.price && <p className="wrap-anywhere">Цена на витрине · {item.price}</p>}
          {choices.length > 0 && <WishlistOfferAddonFields label="Включить в предложение" items={choices} selected={addons} onChange={setSelectedAddons} disabled={busy} />}
          {!recipient && <OfferRecipients space={space} recipients={recipients} onChange={updateRecipients} disabled={busy} />}
          {!recipient && singleRecipient && <BuyerWishes key={singleRecipient.id} space={space} buyerId={singleRecipient.id}
            value={selectedWishId} onChange={setSelectedWishId} disabled={busy} />}
          <Field>
            <FieldLabel htmlFor={`${prefix}-price`}>Итоговая цена в роллах</FieldLabel>
            <Input id={`${prefix}-price`} type="number" min="1" max="1000000" step="1" required value={price} disabled={busy} onChange={event => setPrice(event.target.value)} />
            {itemType === "product" && <FieldDescription>Включите доставку в итоговую цену.</FieldDescription>}
          </Field>
          <Field>
            <FieldLabel htmlFor={`${prefix}-fulfillment`}>{fulfillmentLabel(itemType)}</FieldLabel>
            <Input id={`${prefix}-fulfillment`} required maxLength={240} value={fulfillment} disabled={busy}
              onChange={event => setFulfillment(event.target.value)} placeholder="Например, в течение 3 дней после оплаты" />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${prefix}-duration`}>Срок действия предложения</FieldLabel>
            <Select value={duration} onValueChange={setDuration} disabled={busy}>
              <SelectTrigger id={`${prefix}-duration`} className="w-full"><SelectValue>{() => durations.find(([value]) => value === duration)?.[1]}</SelectValue></SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>{durations.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          {recipients.length > 1 && <p>Каждый получит отдельное предложение с этими условиями.</p>}
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        </DrawerBody>
        <DrawerFooter onBack={close}>
          <Button type="submit" disabled={!valid || busy}>{busy ? "Отправляем…" : recipients.length > 1 ? `Отправить (${recipients.length})` : "Отправить предложение"}</Button>
        </DrawerFooter>
      </form>
    </DrawerContent>
  </Drawer>;
}
