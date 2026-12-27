import { createContext, useContext } from "react";
import { ArrowLeft } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { MobileFormFooter, MobileFormScreen } from "@/components/mobile-form-pages";
import { ControlBar } from "@/components/control-bar";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import * as Sheet from "@/components/ui/drawer";
import { cn } from "@/lib/utils";

// Product composition: native form pages on phones with an opt-in bottom drawer.
const FormMode = createContext(false);
export function Drawer({ children, mobileDrawer = false, onAfterClose, onOpenChangeComplete, ...props }) {
  const mobile = useIsMobile();
  return mobile && !mobileDrawer
    ? <MobileFormScreen open={props.open} onOpenChange={props.onOpenChange} onAfterClose={onAfterClose}><FormMode.Provider value>{children}</FormMode.Provider></MobileFormScreen>
    : <Sheet.Drawer {...props} swipeDirection={mobile ? "down" : "right"} showSwipeHandle={mobile} onOpenChangeComplete={(open) => { onOpenChangeComplete?.(open); if (!open) onAfterClose?.(); }}><FormMode.Provider value={false}>{children}</FormMode.Provider></Sheet.Drawer>;
}
export const DrawerTrigger = Sheet.DrawerTrigger;

export function DrawerContent({ children, className, finalFocus, initialFocus, ...props }) {
  const page = useContext(FormMode);
  if (!page) return <Sheet.DrawerContent className={className} finalFocus={finalFocus} initialFocus={initialFocus} {...props}>{children}</Sheet.DrawerContent>;
  const domProps = Object.fromEntries(Object.entries(props).filter(([key]) => ["id", "style", "ref", "tabIndex", "onKeyDown", "onFocus", "onBlur"].includes(key) || /^(aria-|data-)/.test(key)));
  return <section {...domProps} className={cn("mobile-form-page__surface", className)}>{children}</section>;
}
export function DrawerHeader({ className, ...props }) {
  return useContext(FormMode)
    ? <header className={cn("mobile-form-page__header flex min-w-0 flex-col gap-1 p-4 text-start", className)} {...props} />
    : <Sheet.DrawerHeader className={cn("min-w-0 gap-1 text-start md:gap-1", className)} {...props} />;
}
export function DrawerTitle({ as, className, ...props }) {
  const nativePage = useContext(FormMode);
  const Title = as ?? (nativePage ? "h1" : Sheet.DrawerTitle);
  return <Title className={cn("min-w-0 wrap-anywhere text-start font-heading text-2xl font-semibold text-foreground outline-none", className)} {...props} />;
}
export function DrawerSectionHeader({ title, titleId, titleRef, description, descriptionId, descriptionClassName, startAction, endAction, borderless = false, className }) {
  const heading = <DrawerTitle id={titleId} ref={titleRef} tabIndex={titleRef ? -1 : undefined} className="flex-1">{title}</DrawerTitle>;
  return <ControlBar as={DrawerHeader}
    className={cn("app-drawer-section-header flex-row items-center gap-(--layout-inline-gap) p-(--layout-item-gap) md:gap-(--layout-inline-gap)", className)}
    data-borderless={borderless || undefined}>
    {startAction}
    {description ? <div className="grid min-w-0 flex-1 gap-1 text-left">
      {heading}
      <DrawerDescription id={descriptionId} className={descriptionClassName}>{description}</DrawerDescription>
    </div> : heading}
    {endAction}
  </ControlBar>;
}
export function DrawerDescription({ className, ...props }) {
  const Description = useContext(FormMode) ? "p" : Sheet.DrawerDescription;
  return <Description className={cn("wrap-anywhere text-start text-sm text-muted-foreground", className)} {...props} />;
}
export function DrawerBody({ children, className }) {
  const nativePage = useContext(FormMode);
  const content = <div className={cn("min-w-0 p-(--layout-item-gap)", className)}>{children}</div>;
  return nativePage ? content : <ScrollArea className="app-drawer-body min-h-0 min-w-0 flex-1">{content}</ScrollArea>;
}
export function DrawerFooter({ className, onBack, ...props }) {
  return useContext(FormMode) ? <MobileFormFooter className={className} onBack={onBack} {...props} /> : <ControlBar as={Sheet.DrawerFooter} className={cn("app-form-actions", className)} {...props} />;
}
export function DrawerClose(props) {
  // Every native form page has one common fixed Back action at the bottom.
  const page = useContext(FormMode);
  if (page) return null;
  return props.render?.props.size?.startsWith("icon")
    ? <ControlBar className="contents"><Sheet.DrawerClose {...props} data-control-icon="" /></ControlBar>
    : <Sheet.DrawerClose {...props} />;
}

export function DrawerBack({ disabled }) {
  return <DrawerClose render={<Button type="button" variant="outline" size="icon" disabled={disabled} />} aria-label="Назад" title="Назад">
    <ArrowLeft aria-hidden="true" />
  </DrawerClose>;
}
