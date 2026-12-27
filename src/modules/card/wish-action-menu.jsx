import { createContext, useContext, useId, useRef, useState } from "react";
import { ArrowLeft, Check, ChevronRight } from "lucide-react";
import { Drawer, DrawerBody, DrawerContent, DrawerTitle, DrawerTrigger } from "@/components/form-surface";
import { Button } from "@/components/ui/button";
import * as Menu from "@/components/ui/dropdown-menu";
import { useIsMobile } from "@/hooks/use-mobile";

const Sheet = createContext(null);
const Submenu = createContext(null);

// Only the overflow trigger opts in. The list picker also uses these items.
export function DropdownMenu({ mobileSheet, ...props }) {
  const mobile = useIsMobile();
  return mobileSheet && mobile ? <ActionSheet {...props} /> : <Menu.DropdownMenu {...props} />;
}

function ActionSheet({ open, onOpenChange, onOpenChangeComplete, children }) {
  const [panel, setPanel] = useState(null);
  const pending = useRef(null);
  function select(action) {
    pending.current = action;
    onOpenChange(false);
  }
  return <Drawer mobileDrawer open={open} onOpenChange={onOpenChange} onAfterClose={() => {
    const action = pending.current;
    pending.current = null;
    setPanel(null);
    action?.();
    onOpenChangeComplete?.(false);
  }}>
    <Sheet.Provider value={{ panel, setPanel, select }}>{children}</Sheet.Provider>
  </Drawer>;
}

export function DropdownMenuTrigger(props) {
  return useContext(Sheet) ? <DrawerTrigger {...props} /> : <Menu.DropdownMenuTrigger {...props} />;
}

export function DropdownMenuContent(props) {
  const sheet = useContext(Sheet);
  if (!sheet) return <Menu.DropdownMenuContent {...props} />;
  const label = props["aria-label"];
  return <DrawerContent id={props.id} className="rollapp-body pb-[env(safe-area-inset-bottom)]">
    <DrawerTitle className="sr-only">{label}</DrawerTitle>
    <DrawerBody className="pt-2">
      <div data-wish-actions="" className="flex min-w-0 flex-col gap-2 [&_.overflow-y-auto]:contents [&_.card-menu__list-scroll]:contents">
        {props.children}
      </div>
    </DrawerBody>
  </DrawerContent>;
}

function Row({ variant = "ghost", render, ...props }) {
  return <Button data-content-control="" variant={variant} data-variant={variant}
    render={render} nativeButton={!render}
    className="h-auto min-h-12 w-full justify-start gap-3 px-2 py-2 text-left text-lg whitespace-normal [&>svg]:size-5"
    {...props} />;
}

export function DropdownMenuItem(props) {
  const sheet = useContext(Sheet);
  const sub = useContext(Submenu);
  if (!sheet) return <Menu.DropdownMenuItem {...props} />;
  if (sheet.panel !== sub) return null;
  const { onClick, children, disabled, render, variant, "aria-haspopup": popup } = props;
  return <Row disabled={disabled} render={render} variant={variant} aria-haspopup={popup} onClick={() => {
    // Dialogs need the drawer to release focus first. Sharing requires the original tap.
    if (popup === "dialog") return sheet.select(onClick);
    sheet.select();
    onClick?.();
  }}>{children}</Row>;
}

export function DropdownMenuCheckboxItem({ showCheck, ...props }) {
  if (!useContext(Sheet)) return <Menu.DropdownMenuCheckboxItem {...props} />;
  return <Row aria-pressed={props.checked} disabled={props.disabled}
    onClick={() => props.onCheckedChange(!props.checked)}>
    {props.children}
    {props.checked && showCheck && <Check className="ml-auto" />}
  </Row>;
}

export function DropdownMenuGroup(props) {
  return useContext(Sheet) ? props.children : <Menu.DropdownMenuGroup {...props} />;
}

export function DropdownMenuLabel(props) {
  return useContext(Sheet) ? <strong className="px-2">{props.children}</strong> : <Menu.DropdownMenuLabel {...props} />;
}

export function DropdownMenuSeparator(props) {
  return useContext(Sheet) ? null : <Menu.DropdownMenuSeparator {...props} />;
}

export function DropdownMenuSub(props) {
  const sheet = useContext(Sheet);
  const id = useId();
  if (!sheet) return <Menu.DropdownMenuSub {...props} />;
  if (sheet.panel && sheet.panel !== id) return null;
  return <Submenu.Provider value={id}>{props.children}</Submenu.Provider>;
}

export function DropdownMenuSubTrigger(props) {
  const sheet = useContext(Sheet);
  const id = useContext(Submenu);
  if (!sheet) return <Menu.DropdownMenuSubTrigger {...props} />;
  return sheet.panel ? null : <Row disabled={props.disabled} onClick={() => sheet.setPanel(id)}>
    {props.children}<ChevronRight className="ml-auto" />
  </Row>;
}

export function DropdownMenuSubContent(props) {
  const sheet = useContext(Sheet);
  const id = useContext(Submenu);
  if (!sheet) return <Menu.DropdownMenuSubContent {...props} />;
  return sheet.panel === id && <>
    <Row autoFocus onClick={() => sheet.setPanel(null)}><ArrowLeft />Назад</Row>
    {props.children}
  </>;
}
