import { useNativeFormPageActive } from "@/components/mobile-form-pages";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

// Full-screen composition of the shared Dialog. Nested sibling drawers can
// suspend its focus trap while keeping the current screen mounted.
export function FullscreenDialog({ busy = false, suspended = false, forceDark = true, onClose, className, children, ...props }) {
  const nativeFormOpen = useNativeFormPageActive();
  suspended = suspended || nativeFormOpen;
  return (
    <Dialog
      open
      modal={!suspended}
      disablePointerDismissal
      onOpenChange={(open, details) => {
        if (!open && !busy && !suspended) onClose();
        else details.cancel();
      }}
    >
      <DialogContent
        className={cn("app-fullscreen-dialog inset-x-0! top-(--app-visual-top,0px)! bottom-auto! block h-(--app-visual-height,100dvh)! min-h-0! max-h-none! w-full! max-w-none! translate-none! transform-none! rounded-none bg-background p-0! ring-0 data-open:animate-none data-closed:animate-none", forceDark && "app-layout--dark", className)}
        data-native-form-suspended={nativeFormOpen || undefined}
        initialFocus={nativeFormOpen ? false : undefined}
        showCloseButton={false}
        {...props}
      >
        {children}
      </DialogContent>
    </Dialog>
  );
}
