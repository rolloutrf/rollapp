import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Carousel, CarouselContent, CarouselItem } from "@/components/ui/carousel";
import { ControlBar } from "@/components/control-bar";
import { api } from "@/modules/runtime/api.js";
import { formatRolls } from "../../../shared/modules/payments/rolls.js";
import { FinanceBalanceAmount } from "./finance-overview.jsx";

const accountLabels = {
  collecting: "Сбор открыт", paused: "Сбор приостановлен", awaiting_funds: "Ожидает зачисления",
  funded: "Сбор закрыт", archived: "Расформирован",
};

export function FinanceAccounts({ accounts, selectedId, onSelect, children }) {
  const [carousel, setCarousel] = useState(null);
  const selectedIndex = accounts.findIndex(account => account.id === selectedId) + 1;

  useEffect(() => {
    if (!carousel) return;
    const alignSelection = () => {
      if (carousel.selectedScrollSnap() !== selectedIndex) carousel.scrollTo(selectedIndex, true);
    };
    const selectAccount = () => onSelect(accounts[carousel.selectedScrollSnap() - 1]?.id ?? null);
    alignSelection();
    carousel.on("reInit", alignSelection).on("select", selectAccount);
    return () => { carousel.off("reInit", alignSelection).off("select", selectAccount); };
  }, [carousel, accounts, selectedIndex, onSelect]);

  if (!accounts.length) return children;
  return <Carousel setApi={setCarousel} tabIndex={0} aria-label="Счета сборов" className="grid min-w-0 gap-4">
    <span className="sr-only" role="status">{accounts[selectedIndex - 1]?.title ?? "Основной счёт"}</span>
    <div className="flex items-center justify-between gap-2">
      <h2 className="font-heading text-2xl font-semibold">Счета</h2>
      <ControlBar className="flex gap-2" aria-label="Переключение счетов">
        <Button type="button" variant="outline" size="icon" data-control-icon="" aria-label="Предыдущий счёт"
          disabled={!carousel || selectedIndex === 0} onClick={() => carousel.scrollPrev()}><ChevronLeft aria-hidden="true" /></Button>
        <Button type="button" variant="outline" size="icon" data-control-icon="" aria-label="Следующий счёт"
          disabled={!carousel || selectedIndex === accounts.length} onClick={() => carousel.scrollNext()}><ChevronRight aria-hidden="true" /></Button>
      </ControlBar>
    </div>
    <CarouselContent className="ml-0 touch-pan-y" data-base-ui-swipe-ignore="">
      <CarouselItem className="grid content-start gap-4 pl-0" aria-label="Основной счёт" inert={selectedIndex !== 0 || undefined}>
        <p className="text-center text-muted-foreground">Основной счёт</p>
        {children}
      </CarouselItem>
      {accounts.map((account, index) => <CarouselItem key={account.id} className="pl-0" aria-label={account.title}
        inert={selectedIndex !== index + 1 || undefined}>
        <section className="finance-balance grid min-w-0 gap-4 text-center" aria-label="Баланс счёта сбора">
          <h3 className="wrap-anywhere text-rollapp-body font-semibold">{account.title}</h3>
          <FinanceBalanceAmount balance={account.balance} />
          <p className="wrap-anywhere text-muted-foreground">{accountLabels[account.status]} · {formatRolls(account.balance)} на счёте из {formatRolls(account.target)}</p>
          {account.card && <p className="text-caption text-muted-foreground">Тестовая карта · {account.card.id.slice(-8)}</p>}
        </section>
      </CarouselItem>)}
    </CarouselContent>
  </Carousel>;
}

export function FundraiserAccountActions({ account, ownerId, onChanged }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const release = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api.post(`/rolls/fundraiser-accounts/${encodeURIComponent(account.id)}/release`, {}, { accountId: ownerId });
      setOpen(false);
      await onChanged();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  };

  if (account.status !== "archived" || account.balance <= 0) return null;
  return <>
    <ControlBar className="flex justify-center">
      <Button type="button" variant="outline" onClick={() => { setError(""); setOpen(true); }}>Вернуть в кошелёк</Button>
    </ControlBar>
    <AlertDialog open={open} onOpenChange={value => { if (!busy) setOpen(value); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Вернуть роллы в кошелёк?</AlertDialogTitle>
          <AlertDialogDescription>Со счёта «{account.title}» в ваш кошелёк вернутся {formatRolls(account.balance)}.</AlertDialogDescription>
        </AlertDialogHeader>
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Отмена</AlertDialogCancel>
          <AlertDialogAction disabled={busy} onClick={event => { event.preventDefault(); void release(); }}>Вернуть роллы</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}
