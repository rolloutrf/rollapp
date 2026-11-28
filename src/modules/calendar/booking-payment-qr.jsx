import { useEffect, useId, useState } from "react";
import QRCode from "qrcode";
import { PageActionButton } from "@/components/page-action-button";
import { Spinner } from "@/components/ui/spinner";
import { bookingPaymentUrl } from "../../../shared/modules/calendar/booking-calendar.js";

export function BookingPaymentQr({ url }) {
  const paymentUrl = bookingPaymentUrl(url);
  const headingId = useId();
  const [attempt, setAttempt] = useState(0);
  const [qr, setQr] = useState(null);

  useEffect(() => {
    if (!paymentUrl) return;
    let current = true;
    setQr(null);
    QRCode.toDataURL(paymentUrl, {
      width: 320,
      margin: 4,
      errorCorrectionLevel: "M",
      color: { dark: "#000000", light: "#ffffff" },
    }).then((src) => {
      if (current) setQr({ src });
    }).catch(() => {
      if (current) setQr({ error: true });
    });
    return () => { current = false; };
  }, [attempt, paymentUrl]);

  if (!paymentUrl) return null;

  return <section className="grid min-w-0 justify-items-start gap-3" aria-labelledby={headingId} data-booking-payment-qr="">
    <div className="grid gap-1">
      <h4 id={headingId} className="font-semibold">Оплата по ВТБ QR</h4>
      <p className="text-muted-foreground">Отсканируйте код в банковском приложении или откройте ссылку на этом устройстве.</p>
    </div>
    {qr?.error
      ? <PageActionButton type="button" variant="outline" onClick={() => setAttempt(value => value + 1)}>Повторить QR-код</PageActionButton>
      : <div className="flex aspect-square w-[min(100%,16rem)] items-center justify-center overflow-hidden rounded-xl bg-white" aria-busy={!qr}>
          {qr ? <img className="block size-full" src={qr.src} alt="QR-код для оплаты ВТБ" />
            : <span className="text-black" role="status"><Spinner /><span className="sr-only">Создаём QR-код для оплаты</span></span>}
        </div>}
    <PageActionButton nativeButton={false} variant="outline" aria-label="Открыть ссылку для оплаты"
      render={<a href={paymentUrl} target="_blank" rel="noopener noreferrer" />}>Открыть оплату</PageActionButton>
  </section>;
}
