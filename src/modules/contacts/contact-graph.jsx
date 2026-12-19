import { useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { ControlBar } from "@/components/control-bar";
import { PageActionButton } from "@/components/page-action-button.jsx";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useIsMobile } from "@/hooks/use-mobile";
import { CONTACT_GRAPH_FILE_LIMIT, parseContactGraph } from "../../../shared/modules/contacts/contact-graph.js";
import "./contact-graph.css";

const nodesPerPage = 8;

function layoutContactNodes(contacts, mobile) {
  const middle = Math.ceil(contacts.length / 2);
  const columns = mobile ? [contacts] : [contacts.slice(0, middle), contacts.slice(middle)];
  const nodes = columns.flatMap((column, columnIndex) => column.map((contact, index) => ({
    ...contact,
    x: mobile ? 30 : columnIndex === 0 ? 36 : 64,
    y: 100 * (index + 1) / (column.length + 1),
    side: !mobile && columnIndex === 0 ? "left" : "right",
  })));
  return { nodes, rows: columns[0].length, centerX: mobile ? 13 : 50 };
}

export function ContactGraph({ launcher, ownerId, onOpenContact, onExit }) {
  const mobile = useIsMobile();
  const fileInput = useRef(null);
  const [contacts, setContacts] = useState(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function loadFile(event) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setError("");
    setLoading(true);
    try {
      if (file.size > CONTACT_GRAPH_FILE_LIMIT) throw new Error("Файл графа должен быть не больше 4 МБ.");
      const value = parseContactGraph(JSON.parse(await file.text()), ownerId);
      setContacts(value);
      setSearch("");
      setPage(0);
    } catch (readError) {
      setError(readError instanceof SyntaxError ? "Не удалось прочитать JSON-файл графа." : readError.message);
    } finally {
      setLoading(false);
    }
  }

  const needle = search.trim().toLocaleLowerCase("ru");
  const matches = contacts?.filter(contact => contact.name.toLocaleLowerCase("ru").includes(needle)) || [];
  const { nodes, rows, centerX } = layoutContactNodes(matches.slice(page * nodesPerPage, (page + 1) * nodesPerPage), mobile);
  const pageCount = Math.ceil(matches.length / nodesPerPage);

  return (
    <section className="contact-graph" aria-label="Граф контактов">
      <div className="contact-graph__toolbar">
        <ControlBar>
          <Button type="button" size="icon" variant="outline" data-control-icon="" onClick={onExit}
            aria-label="Вернуться к контактам" title="Вернуться к контактам">
            <ArrowLeft aria-hidden="true" />
          </Button>
        </ControlBar>
        {launcher}
        <Input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={loadFile} />
        <PageActionButton type="button" variant="outline" disabled={loading} aria-busy={loading || undefined} onClick={() => fileInput.current?.click()}>
          {loading ? "Открываем файл…" : "Открыть файл графа"}
        </PageActionButton>
        {Boolean(contacts?.length) && <Input type="search" aria-label="Найти контакт в графе" placeholder="Найти контакт в графе" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} />}
      </div>
      {error && <p role="alert" className="rollapp-body">{error}</p>}
      {contacts === null ? <p className="rollapp-body text-muted-foreground">Откройте файл сверки Facebook с контактами Rollapp. Граф останется в этой вкладке.</p>
        : contacts.length === 0 ? <p className="rollapp-body">В файле нет подтверждённых связей.</p>
        : <>
          <p data-typography="caption" className="text-muted-foreground" aria-live="polite">Прямые связи Facebook: {matches.length}{needle ? ` из ${contacts.length}` : ""}</p>
          {nodes.length ? <div className="contact-graph__plot" role="group" aria-label="Подтверждённые прямые связи" data-mobile={mobile || undefined} style={{ "--graph-rows": rows, "--graph-center": `${centerX}%` }}>
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              {nodes.map(({ id, x, y }) => <line key={id} x1={centerX} y1="50" x2={x} y2={y} vectorEffect="non-scaling-stroke" />)}
            </svg>
            <span className="contact-graph__self">Вы</span>
            {nodes.map(({ id, name, x, y, side }) => <Button key={id} type="button" variant="outline" className="contact-graph__node" data-side={side} style={{ left: `${x}%`, top: `${y}%` }} aria-label={`Открыть контакт ${name}`} title={name} onClick={() => onOpenContact(id)}>
              <span className="truncate">{name}</span>
            </Button>)}
          </div> : <p role="status" className="rollapp-body">Контакты по этому запросу не найдены.</p>}
          {pageCount > 1 && <div className="contact-graph__toolbar" role="group" aria-label="Страницы графа">
            <PageActionButton type="button" variant="outline" disabled={page === 0} onClick={() => setPage(value => value - 1)}>Назад</PageActionButton>
            <span data-typography="caption" aria-live="polite">{page + 1} из {pageCount}</span>
            <PageActionButton type="button" variant="outline" disabled={page + 1 === pageCount} onClick={() => setPage(value => value + 1)}>Далее</PageActionButton>
          </div>}
        </>}
    </section>
  );
}
