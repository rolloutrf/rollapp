import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { downloadContactFile } from "./download-contact-file.js";
import { api } from "../runtime/api.js";
import { useToast } from "../shell/toast.jsx";

export function ContactExportButton() {
  const toast = useToast();
  const request = useRef(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => { request.current?.abort(); }, []);

  async function exportContacts() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      const snapshot = await api.get("/contacts/export", { signal: controller.signal });
      if (controller.signal.aborted) return;
      downloadContactFile({
        content: JSON.stringify(snapshot, null, 2),
        type: "application/json;charset=utf-8",
        filename: "rollapp-contacts.json",
      });
    } catch (error) {
      if (!controller.signal.aborted) toast(error.message || "Не удалось выгрузить контакты", "error");
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <Button type="button" size="icon" variant="outline" data-control-icon=""
      aria-label="Скачать контакты и граф" title="Скачать контакты и граф"
      disabled={busy} aria-busy={busy || undefined} onClick={exportContacts}>
      {busy ? <Spinner aria-hidden="true" /> : <Download aria-hidden="true" />}
    </Button>
  );
}
