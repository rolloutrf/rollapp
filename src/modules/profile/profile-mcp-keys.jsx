import { useEffect, useRef, useState } from "react";
import { Check, Copy, Eye, EyeOff } from "lucide-react";
import { api } from "@/modules/runtime/api.js";
import { ControlBar } from "@/components/control-bar";
import { EditorDeleteAction } from "@/components/editor-delete-action";
import { DrawerBody, DrawerFooter } from "@/components/form-surface";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { McpPermissions } from "../auth/mcp-permissions.jsx";
import { mcpSetupBundle, rollappMcpUrl } from "../../../shared/modules/profile/mcp-setup.js";

const scopeLabels = { read: "Только чтение", write: "Чтение и запись" };
const accessLabels = { workspace: "Планирование и вишлист", all: "Все разделы" };
const expiryFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium" });

function ConnectionSteps({ issued }) {
  const [visible, setVisible] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const heading = useRef(null);

  useEffect(() => {
    heading.current.focus();
    heading.current.scrollIntoView({ block: "nearest" });
  }, []);

  useEffect(() => {
    if (!feedback || feedback.error) return;
    const timer = setTimeout(() => setFeedback(null), 3000);
    return () => clearTimeout(timer);
  }, [feedback]);

  async function copy(field, value, message) {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback({ field, message });
    } catch {
      setFeedback({ error: true, field, message: field === "url"
        ? "Буфер обмена недоступен. Выделите адрес и скопируйте вручную."
        : "Буфер обмена недоступен. Нажмите «Показать ключ» и скопируйте его вручную." });
    }
  }

  function notice(field) {
    if (feedback?.field !== field) return null;
    return <p role="status" className={feedback.error ? "text-destructive" : field === "bundle" ? undefined : "sr-only"}>
      {feedback.message}
    </p>;
  }
  const copied = field => feedback?.field === field && !feedback.error;

  return <>
    <div className="grid gap-1">
      <h3 ref={heading} tabIndex={-1} className="font-medium">Ключ готов · {scopeLabels[issued.scope]}</h3>
      <p>В настройках MCP добавьте сервер Rollapp и выберите Streamable HTTP.</p>
    </div>
    <Field>
      <FieldLabel htmlFor="mcp-server">1. Адрес сервера</FieldLabel>
      <div className="flex min-w-0 items-center gap-2">
        <Input id="mcp-server" readOnly value={rollappMcpUrl} onFocus={event => event.currentTarget.select()} />
        <ControlBar className="flex shrink-0 gap-2">
          <Button type="button" variant="outline" size="icon" data-control-icon="" aria-label="Скопировать адрес"
            onClick={() => copy("url", rollappMcpUrl, "Адрес скопирован")}>{copied("url") ? <Check /> : <Copy />}</Button>
        </ControlBar>
      </div>
      {notice("url")}
    </Field>
    <Field>
      <FieldLabel htmlFor="mcp-issued-key">2. Ключ для поля Bearer token</FieldLabel>
      <div className="flex min-w-0 items-center gap-2">
        <Input id="mcp-issued-key" type={visible ? "text" : "password"} readOnly value={issued.token}
          spellCheck={false} autoComplete="off" onFocus={event => event.currentTarget.select()} />
        <ControlBar className="flex shrink-0 gap-2">
          <Button type="button" variant="outline" size="icon" data-control-icon="" aria-label={visible ? "Скрыть ключ" : "Показать ключ"}
            onClick={() => setVisible(!visible)}>{visible ? <EyeOff /> : <Eye />}</Button>
          <Button type="button" variant="outline" size="icon" data-control-icon="" aria-label="Скопировать ключ"
            onClick={() => copy("key", issued.token, "Ключ скопирован")}>{copied("key") ? <Check /> : <Copy />}</Button>
        </ControlBar>
      </div>
      {notice("key")}
      <FieldDescription>Сохраните ключ сейчас. После закрытия он будет скрыт.</FieldDescription>
    </Field>
    <div className="grid gap-1">
      <p className="font-medium">3. Проверьте подключение</p>
      <p>Спросите «Какие у меня заметки в Rollapp?»{issued.scope === "write" && " Затем попробуйте «Создай заметку „Идеи“»."}</p>
    </div>
    <Accordion>
      <AccordionItem value="agent">
        <AccordionTrigger className="min-h-12 items-center gap-2 text-rollapp-body!">Настроить через ассистента</AccordionTrigger>
        <AccordionContent>
          <div className="grid min-w-0 gap-2 rollapp-body">
            <p>Сообщение содержит ключ. Передайте его только доверенному помощнику, который умеет настраивать MCP.</p>
            <Button type="button" variant="outline" className="h-auto min-h-12 whitespace-normal"
              onClick={() => copy("bundle", mcpSetupBundle(issued.token), "Ключ и инструкция скопированы")}>
              Скопировать ключ и инструкцию
            </Button>
            {notice("bundle")}
          </div>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  </>;
}

export function ProfileMcpKeys({ onBusyChange }) {
  const [mode, setMode] = useState("oauth");
  const [linkFeedback, setLinkFeedback] = useState("");
  const [keys, setKeys] = useState(null);
  const [reload, setReload] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [issueError, setIssueError] = useState("");
  const [allowWrite, setAllowWrite] = useState(false);
  const [allSections, setAllSections] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [issuedKey, setIssuedKey] = useState(null);
  const busy = issuing || revoking;
  const submit = useRef(null);

  useEffect(() => {
    let active = true;
    api.get("/mcp/tokens").then(
      ({ keys: savedKeys }) => { if (active) setKeys(savedKeys); },
      (error) => { if (active) setLoadError(error.message); },
    );
    return () => { active = false; };
  }, [reload]);

  const issueKey = async (event) => {
    event.preventDefault();
    if (!keys || busy) return;
    if (mode === "oauth") {
      try {
        await navigator.clipboard.writeText(rollappMcpUrl);
        setLinkFeedback("Ссылка скопирована");
      } catch {
        setLinkFeedback("Выделите ссылку и скопируйте вручную.");
      }
      return;
    }
    if (issuedKey) {
      setIssuedKey(null);
      submit.current.focus();
      return;
    }
    setIssuing(true);
    onBusyChange(true);
    setIssueError("");
    try {
      const { token, ...summary } = await api.post("/mcp/tokens", {
        scope: allowWrite ? "write" : "read", access: allSections ? "all" : "workspace",
      });
      setKeys((current) => [summary, ...current]);
      setIssuedKey({ ...summary, token });
      setAllowWrite(false);
      setAllSections(false);
    } catch (error) {
      setIssueError(error.message);
    } finally {
      setIssuing(false);
      onBusyChange(false);
    }
  };

  const revokeKey = (id) => {
    setKeys((current) => current.filter((key) => key.id !== id));
    if (issuedKey?.id === id) setIssuedKey(null);
  };

  return <form onSubmit={issueKey} className="flex min-h-0 flex-1 flex-col">
    <DrawerBody>
      <section aria-label="Подключения MCP" className="rollapp-body grid min-w-0 gap-4">
        {!keys && (loadError
          ? <div className="grid gap-2" role="alert">
            <p className="text-destructive">{loadError}</p>
            <Button type="button" variant="outline" onClick={() => { setLoadError(""); setReload(reload + 1); }}>Повторить</Button>
          </div>
          : <div className="flex items-center gap-2" role="status"><Spinner />Загружаем подключения…</div>)}
        {keys && <>
          {issuedKey ? <ConnectionSteps issued={issuedKey} /> : <Tabs className="min-w-0 gap-4" value={mode}
            onValueChange={value => { setMode(value); setLinkFeedback(""); }}>
            <ControlBar>
              <TabsList variant="line" aria-label="Способ подключения" className="w-full">
                <TabsTrigger value="oauth" disabled={busy}>По ссылке</TabsTrigger>
                <TabsTrigger value="key" disabled={busy}>По ключу</TabsTrigger>
              </TabsList>
            </ControlBar>
            <TabsContent value="oauth" className="grid min-w-0 gap-3">
              <Field>
                <FieldLabel htmlFor="mcp-url">Ссылка для ChatGPT и других клиентов</FieldLabel>
                <Textarea id="mcp-url" rows={2} className="resize-none wrap-anywhere" readOnly value={rollappMcpUrl} onFocus={event => event.currentTarget.select()} />
                {linkFeedback && <FieldDescription role="status">{linkFeedback}</FieldDescription>}
              </Field>
              <p>Добавьте сервер MCP в клиенте, вставьте ссылку и выберите OAuth. Войдите в Rollapp и подтвердите доступ.</p>
            </TabsContent>
            <TabsContent value="key" className="grid min-w-0 gap-4">
              <p>Ключ на 30 дней откроет задачи, заметки, календарь и вишлист.</p>
              <McpPermissions allowWrite={allowWrite} setAllowWrite={setAllowWrite} allSections={allSections}
                setAllSections={setAllSections} busy={busy} />
              {issueError && <p role="alert" className="text-destructive">{issueError}</p>}
            </TabsContent>
          </Tabs>}
          {keys.length ? <ul aria-label="Активные подключения" className="grid gap-2">
            {keys.map(({ id, scope, access, expiresAt, clientHost }) => <li key={id} className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-border p-3">
              <div className="grid min-w-0 gap-1">
                <p className="font-medium wrap-anywhere">{clientHost ? `${clientHost} · OAuth` : `Ключ …${id.slice(-8)}`}</p>
                <span className="text-xs text-muted-foreground">{accessLabels[access] ?? "Задачи и вишлист"}</span>
                <span className="text-xs text-muted-foreground">{scopeLabels[scope] ?? "Ранее выпущенный ключ"} · до {expiryFormat.format(new Date(expiresAt))}</span>
              </div>
              <ControlBar className="shrink-0">
                <EditorDeleteAction
                  title={clientHost ? "Отключить приложение?" : "Отозвать ключ MCP?"}
                  description={clientHost ? `${clientHost} потеряет доступ к Rollapp.` : `Клиенты с ключом …${id.slice(-8)} потеряют доступ.`}
                  label={clientHost ? `Отключить ${clientHost}` : `Отозвать ключ …${id.slice(-8)}`}
                  disabled={busy}
                  onBusyChange={(value) => { setRevoking(value); onBusyChange(value); }}
                  onDelete={() => api.delete(`/mcp/tokens/${id}`)}
                  onDeleted={() => revokeKey(id)}
                />
              </ControlBar>
            </li>)}
          </ul> : <p className="text-muted-foreground">Активных подключений пока нет.</p>}
        </>}
      </section>
    </DrawerBody>
    <DrawerFooter>
      <Button ref={submit} type="submit" disabled={!keys || busy} aria-busy={issuing || undefined}>
        {mode === "oauth" ? "Скопировать ссылку" : issuedKey ? "Готово" : "Создать ключ"}
      </Button>
    </DrawerFooter>
  </form>;
}
