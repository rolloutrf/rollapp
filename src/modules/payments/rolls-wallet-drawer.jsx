import { X } from "lucide-react";
import { Drawer, DrawerClose, DrawerContent, DrawerSectionHeader, DrawerTrigger } from "@/components/form-surface";
import { Button } from "@/components/ui/button";
import { RollsWallet } from "./rolls-wallet.jsx";

export function RollsWalletDrawerAction({ user }) {
  return <Drawer mobileDrawer>
    <DrawerTrigger render={<Button type="button" variant="link" className="w-fit self-start px-0 underline" />}>
      Открыть «Финансы»
    </DrawerTrigger>
    <DrawerContent className="app-drawer--form rollapp-body">
      <DrawerSectionHeader title="Финансы" endAction={
        <DrawerClose render={<Button type="button" variant="outline" size="icon" data-control-icon />} aria-label="Закрыть финансы">
          <X aria-hidden="true" />
        </DrawerClose>
      } />
      <RollsWallet user={user} embedded />
    </DrawerContent>
  </Drawer>;
}
