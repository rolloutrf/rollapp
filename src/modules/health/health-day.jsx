import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/modules/shell/page-feedback.jsx";
import { isPlanningDate, localDateKey } from "../../../shared/modules/planning/planning.js";

export function useHealthDay() {
  const [today, setToday] = useState(() => localDateKey(new Date()));
  const [search, setSearch] = useSearchParams();
  const requestedDate = search.get("date");
  const date = isPlanningDate(requestedDate) ? requestedDate : today;

  useEffect(() => {
    let timer;
    const refresh = () => {
      clearTimeout(timer);
      const now = new Date();
      setToday(localDateKey(now));
      const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = setTimeout(refresh, nextDay.getTime() - now.getTime() + 50);
    };
    refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  const setDate = (nextDate) => setSearch((current) => {
    const next = new URLSearchParams(current);
    if (nextDate === today) next.delete("date"); else next.set("date", nextDate);
    return next;
  });
  return { date, today, setDate };
}

export function HealthDayCardAction({ label, onClick }) {
  return <Button data-content-control="" type="button" variant="ghost" className="absolute inset-0 z-10 h-full w-full rounded-xl bg-transparent p-0 text-left hover:bg-transparent active:translate-y-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring" aria-label={label} onClick={onClick} />;
}

export function HealthDayEmpty({ icon, title, text, actionLabel, onAction }) {
  return <div className="health-tracker__body relative min-w-0">
    <EmptyState icon={icon} title={title} text={text} />
    {onAction && <HealthDayCardAction label={actionLabel} onClick={onAction} />}
  </div>;
}
