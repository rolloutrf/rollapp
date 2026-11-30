import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SUBSCRIPTION_CURRENCIES } from "../../../shared/modules/calendar/subscription-calendar.js";

export function SubscriptionCurrencySelect({ id, value, onChange, disabled, className }) {
  return <Select value={value} disabled={disabled} onValueChange={(next) => { if (next) onChange(next); }}>
    <SelectTrigger id={id} className={className}><SelectValue>{value}</SelectValue></SelectTrigger>
    <SelectContent alignItemWithTrigger={false}>
      <SelectGroup>{SUBSCRIPTION_CURRENCIES.map((currency) => <SelectItem key={currency} value={currency}>{currency}</SelectItem>)}</SelectGroup>
    </SelectContent>
  </Select>;
}
