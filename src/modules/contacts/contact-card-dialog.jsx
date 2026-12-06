import { lazy, Suspense, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { MoreHorizontal, QrCode, X } from "lucide-react";
import { publicContactCard, contactCardDownload, contactCardDisplayUrl } from "../../../shared/modules/contacts/contact-card.js";
import { ControlBar } from "@/components/control-bar";
import { DrawerFooter } from "@/components/form-surface";
import { PageActionButton } from "@/components/page-action-button";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { SignedCardVerifier } from "@/components/signed-card-verifier";
const TonCardSigner = lazy(() => import("@/components/ton-card-signer"));

function downloadCard(card, format) {
  const file = contactCardDownload(card, format);
  const url = URL.createObjectURL(new Blob([file.content], { type: file.type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file.filename;
  document.body.append(link);
  try { link.click(); }
  finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

export function ContactCardButton({ profile, canSign = false }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button
      data-control-icon
      type="button"
      variant="outline"
      size="icon"
      aria-label="Визитка"
      title="Визитка"
      onClick={() => setOpen(true)}
    >
      <QrCode aria-hidden="true" />
    </Button>
    {open && <ContactCardDialog key={profile.username} profile={profile} canSign={canSign} onClose={() => setOpen(false)} />}
  </>;
}

function ContactCardDialog({ profile, onClose, canSign }) {
  const [open, setOpen] = useState(true);
  return <Drawer open={open} swipeDirection="right" onOpenChange={setOpen} onOpenChangeComplete={(open) => { if (!open) onClose(); }}>
    <DrawerContent className="app-drawer--form rollapp-body">
      <DrawerHeader className="flex-row items-start gap-2 pt-[max(1rem,env(safe-area-inset-top))]">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <DrawerTitle>Цифровая визитка</DrawerTitle>
          <DrawerDescription>Сохраните контакт или поделитесь ссылкой на профиль.</DrawerDescription>
        </div>
        <ControlBar>
          <DrawerClose render={<Button data-control-icon variant="outline" size="icon" />} aria-label="Закрыть визитку">
            <X aria-hidden="true" />
          </DrawerClose>
        </ControlBar>
      </DrawerHeader>
      <ContactCardContent profile={profile} canSign={canSign} />
    </DrawerContent>
  </Drawer>;
}

// Wallet code is loaded only after the owner explicitly opens signing.
export function ContactCardContent({ profile, canSign = false }) {
  const card = publicContactCard(profile, window.location.origin);
  const [qr, setQr] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [sharing, setSharing] = useState(false);
  const [signingOpen, setSigningOpen] = useState(false);
  const [previous, setPrevious] = useState(null);
  const signingSection = useRef(null);
  const signedFile = useRef(null);
  const canShare = typeof navigator.share === "function";
  const currentQr = qr?.url === card.url ? qr : null;
  useEffect(() => {
    let current = true;
    setQr(null);
    QRCode.toDataURL(card.url, { width: 320, margin: 4, errorCorrectionLevel: "M", color: { dark: "#000000", light: "#ffffff" } })
      .then((src) => { if (current) setQr({ url: card.url, src }); })
      .catch(() => { if (current) setQr({ url: card.url, error: true }); });
    return () => { current = false; };
  }, [card.url, attempt]);
  useEffect(() => {
    if (signingOpen) signingSection.current?.scrollIntoView({ block: "start", behavior: "instant" });
  }, [signingOpen, previous]);
  const run = async (action) => {
    setError(""); setMessage("");
    try { await action(); }
    catch (failure) { if (failure?.name !== "AbortError") setError("Не удалось выполнить действие. Попробуйте ещё раз."); }
  };
  const copyLink = () => run(async () => {
    await navigator.clipboard.writeText(card.url);
    setMessage("Ссылка на профиль скопирована");
  });
  const share = () => run(async () => {
    if (typeof navigator.share !== "function") return copyLink();
    setSharing(true);
    try {
      await navigator.share({ title: `Визитка ${card.name}`, url: card.url });
    } finally { setSharing(false); }
  });
  return <>
      <div className="app-drawer-body flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4" data-contact-card-body>
        <div className="flex flex-col items-center gap-2 text-center">
          <strong className="max-w-full break-words">{card.name}</strong>
          <span className="max-w-full break-words text-muted-foreground">@{card.username}</span>
          {currentQr?.error ? (
            <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>Повторить QR-код</Button>
          ) : (
            <div className="flex aspect-square w-[clamp(8rem,calc(var(--app-visual-height,100dvh)-16rem),16rem)] max-w-full shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white" aria-busy={!currentQr}>
              {currentQr ? <img className="block size-full" src={currentQr.src} alt={`QR-код профиля ${card.name}`} />
                : <span className="text-black" role="status"><Spinner /><span className="sr-only">Создаём QR-код</span></span>}
            </div>
          )}
          <a className="max-w-full wrap-anywhere underline underline-offset-4" href={card.url}>{contactCardDisplayUrl(card.url)}</a>
          <PageActionButton type="button" variant="outline" disabled={sharing} onClick={canShare ? share : copyLink}>
            {canShare ? "Поделиться ссылкой" : "Скопировать ссылку"}
          </PageActionButton>
          {message && <p role="status">{message}</p>}
          {error && <p role="alert">{error}</p>}
        </div>
        {canSign && signingOpen && <div ref={signingSection}>
          <Suspense fallback={<p role="status">Загружаем подключение TON…</p>}><TonCardSigner key={`${card.username}:${card.name}`} profile={card} previous={previous} /></Suspense>
        </div>}
        <SignedCardVerifier key={`${card.username}:${card.name}`} profile={card} inputRef={signedFile} onUpdate={canSign ? (bundle) => { setPrevious(bundle); setSigningOpen(true); } : undefined} />
      </div>
      <DrawerFooter aria-label="Действия с визиткой">
        <Button type="button" onClick={() => run(() => downloadCard(card, "vcard"))}>Сохранить контакт</Button>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button type="button" data-control-icon size="icon" variant="outline" />} aria-label="Ещё действия с визиткой">
            <MoreHorizontal aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="end" className="w-64 max-w-(--available-width)">
            {canShare && <DropdownMenuItem onClick={copyLink}>Скопировать ссылку</DropdownMenuItem>}
            <DropdownMenuItem onClick={() => run(() => downloadCard(card, "json"))}>Скачать данные профиля (JSON)</DropdownMenuItem>
            {canSign && !signingOpen && <DropdownMenuItem onClick={() => { setPrevious(null); setSigningOpen(true); }}>Подписать в TON Testnet</DropdownMenuItem>}
            <DropdownMenuItem onClick={() => signedFile.current?.click()}>Проверить подпись файла</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </DrawerFooter>
  </>;
}
