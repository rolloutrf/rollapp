import { useEffect, useId, useRef, useState } from "react";
import QRCode from "qrcode";
import { ControlBar } from "@/components/control-bar";
import { PageActionButton } from "@/components/page-action-button";
import { Attachment, AttachmentContent, AttachmentMedia, AttachmentTitle } from "@/components/ui/attachment";
import { Field, FieldDescription, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  isBookingPaymentQr, isBookingPaymentUrl, MAX_BOOKING_PAYMENT_URL_LENGTH, MAX_BOOKING_PRICE_RUB,
  MAX_BOOKING_QR_BYTES, normalizeBookingPayment,
} from "../../../shared/modules/calendar/booking-payment.js";

export const initialBookingPayment = {
  paid: false, price: "", method: "link", url: "", qr: "", qrFilename: "", reading: null, error: "",
};

const rubles = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 });

export function formatBookingPrice(priceRub) {
  return priceRub > 0 ? rubles.format(priceRub) : "Бесплатно";
}

export function bookingPaymentPayload(value) {
  if (!value.paid) return normalizeBookingPayment({});
  if (value.method === "qr" && value.reading) throw new Error("Дождитесь загрузки QR-кода.");
  if (value.method === "qr" && value.error) throw new Error(value.error);
  return normalizeBookingPayment({
    priceRub: Number(value.price),
    paymentUrl: value.method === "link" ? value.url.trim() : null,
    paymentQr: value.method === "qr" ? value.qr : null,
  });
}

function PaymentQr({ url, qr }) {
  const [generated, setGenerated] = useState(null);
  useEffect(() => {
    if (qr || !url) return;
    let active = true;
    const timeout = setTimeout(() => {
      QRCode.toDataURL(url, { width: 320, margin: 4, errorCorrectionLevel: "M" })
        .then(image => { if (active) setGenerated({ url, image }); })
        .catch(() => { if (active) setGenerated({ url, image: null }); });
    }, 150);
    return () => { active = false; clearTimeout(timeout); };
  }, [url, qr]);
  const image = qr || (generated?.url === url ? generated?.image : null);
  if (image) return <img src={image} alt="QR-код для перевода эксперту" width={240} height={240}
    className="block h-auto max-h-60 w-auto max-w-full justify-self-start rounded-lg object-contain" />;
  if (url && generated?.url === url) return <p className="text-muted-foreground">Не удалось создать QR-код. Откройте платёжную ссылку.</p>;
  return null;
}

export function BookingPaymentFields({ value, onChange, disabled = false }) {
  const id = useId();
  const fileInput = useRef(null);
  function change(patch) {
    onChange(previous => ({ ...previous, ...patch }));
  }

  function upload(file) {
    if (!file) return;
    const update = (qr, error = "") => onChange(previous => previous.reading === file
      ? { ...previous, reading: null, qr, qrFilename: qr ? file.name : "", error } : previous);
    if (!["image/png", "image/jpeg"].includes(file.type) || file.size > MAX_BOOKING_QR_BYTES) {
      change({ qr: "", qrFilename: "", reading: null, error: "Выберите файл PNG или JPEG размером до 256 КиБ." });
      return;
    }
    change({ qr: "", qrFilename: "", reading: file, error: "" });
    const reader = new FileReader();
    reader.onload = () => {
      if (isBookingPaymentQr(reader.result)) update(reader.result);
      else update("", "Не удалось прочитать изображение. Выберите QR-код в формате PNG или JPEG.");
    };
    reader.onerror = reader.onabort = () => update("", "Не удалось загрузить QR-код. Выберите файл ещё раз.");
    reader.readAsDataURL(file);
  }

  return <div className="grid min-w-0 gap-3">
    <Field orientation="horizontal">
      <FieldLabel htmlFor={id}>Платная консультация</FieldLabel>
      <Switch id={id} checked={value.paid} disabled={disabled} onCheckedChange={paid => change({ paid })} />
    </Field>
    {value.paid && <>
      <Field>
        <FieldLabel htmlFor={`${id}-price`}>Стоимость, ₽</FieldLabel>
        <Input id={`${id}-price`} type="number" min={1} max={MAX_BOOKING_PRICE_RUB} step={1} inputMode="numeric"
          required disabled={disabled} value={value.price} onChange={event => change({ price: event.target.value })} />
      </Field>
      <Field>
        <FieldTitle id={`${id}-method`}>Реквизиты для перевода</FieldTitle>
        <Tabs value={value.method} onValueChange={method => change({ method })}>
          <ControlBar>
            <TabsList aria-labelledby={`${id}-method`} className="w-full rounded-full">
              <TabsTrigger value="link" aria-label="Ссылка из банка" className="min-w-0 rounded-full" disabled={disabled}>Ссылка</TabsTrigger>
              <TabsTrigger value="qr" aria-label="Готовый QR-код" className="min-w-0 rounded-full" disabled={disabled}>QR-код</TabsTrigger>
            </TabsList>
          </ControlBar>
          <TabsContent value="link">
            {value.method === "link" && <Field>
              <FieldLabel htmlFor={`${id}-url`}>Платёжная ссылка</FieldLabel>
              <Input id={`${id}-url`} type="url" inputMode="url" placeholder="https://" maxLength={MAX_BOOKING_PAYMENT_URL_LENGTH}
                required disabled={disabled} value={value.url} aria-describedby={`${id}-url-help`}
                onChange={event => change({ url: event.target.value })} />
              <FieldDescription id={`${id}-url-help`}>Вставьте ссылку ВТБ QR, СБП или другого поддерживаемого банка. Участник увидит QR-код сразу после бронирования.</FieldDescription>
              {isBookingPaymentUrl(value.url.trim()) && <PaymentQr url={value.url.trim()} />}
            </Field>}
          </TabsContent>
          <TabsContent value="qr">
            {value.method === "qr" && <Field className="items-start">
              <Input ref={fileInput} hidden aria-label="QR-код из банка" type="file" accept="image/png,image/jpeg" disabled={disabled}
                onChange={event => { upload(event.target.files?.[0]); event.target.value = ""; }} />
              <PageActionButton type="button" variant="outline" className="w-fit" aria-describedby={`${id}-help`}
                disabled={disabled || Boolean(value.reading)} aria-busy={Boolean(value.reading) || undefined} onClick={() => fileInput.current?.click()}>
                {value.reading ? "Читаем файл…" : value.qr ? "Заменить QR-код" : "Прикрепить QR-код"}
              </PageActionButton>
              <FieldDescription id={`${id}-help`}>PNG или JPEG, до 256 КиБ. QR-код увидит участник после запроса на запись.</FieldDescription>
              {value.error && <p role="alert" className="text-destructive">{value.error}</p>}
              {value.qr && <Attachment className="w-full">
                <AttachmentMedia variant="image" className="w-24 bg-white *:[img]:object-contain">
                  <img src={value.qr} alt="QR-код для перевода эксперту" />
                </AttachmentMedia>
                <AttachmentContent><AttachmentTitle title={value.qrFilename}>{value.qrFilename || "QR-код из банка"}</AttachmentTitle></AttachmentContent>
              </Attachment>}
            </Field>}
          </TabsContent>
        </Tabs>
      </Field>
      <p className="text-muted-foreground">После поступления перевода подтвердите встречу в календаре.</p>
    </>}
  </div>;
}

export function BookingPaymentInstructions({ slot }) {
  if (!slot.bookedByMe || !slot.bookingId || slot.bookingStatus !== "pending" || !slot.priceRub) return null;
  const url = isBookingPaymentUrl(slot.paymentUrl) ? slot.paymentUrl : null;
  const qr = isBookingPaymentQr(slot.paymentQr) ? slot.paymentQr : null;
  return <div className="grid min-w-0 justify-items-start gap-2">
    <h4 className="font-semibold">Перевод эксперту · {formatBookingPrice(slot.priceRub)}</h4>
    <p>Сверьте получателя и сумму в банке. После поступления перевода эксперт подтвердит встречу.</p>
    {url && <PageActionButton nativeButton={false} role="link" render={<a href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" />}>
      Перейти к оплате
    </PageActionButton>}
    {(url || qr) ? <PaymentQr url={url} qr={qr} /> : <p role="status">Реквизиты недоступны. Обновите страницу, чтобы получить их.</p>}
    {!url && qr && <PageActionButton nativeButton={false} role="link" variant="outline"
      render={<a href={qr} download={qr.startsWith("data:image/png;") ? "qr.png" : "qr.jpg"} />}>Скачать QR-код</PageActionButton>}
  </div>;
}
