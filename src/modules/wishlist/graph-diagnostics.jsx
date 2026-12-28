import {useEffect, useState} from "react";
import {X} from "lucide-react";
import {Drawer, DrawerBody, DrawerClose, DrawerContent, DrawerSectionHeader} from "@/components/form-surface";
import {Button} from "@/components/ui/button";
import {api} from "../runtime/api.js";

const checks = {
  missingProjects:"Цели без проектов",
  missingTasks:"Проекты без задач",
  orphanTasks:"Задачи без цели",
  conflicts:"Противоречия между целями",
  stale:"Без движения более 30 дней",
  deficit:"Не хватает бюджета",
};

export function GraphDiagnostics({accountId,close,openLinks}) {
  const [report,setReport] = useState(null);
  const [failed,setFailed] = useState(false);
  const [attempt,retry] = useState(0);
  useEffect(()=>{
    const controller = new AbortController();
    const signal = controller.signal;
    setFailed(false);
    api.get("/planning/entity-links?diagnostics=1",{accountId,signal})
      .then(data=>{ if (!signal.aborted && data.issues) setReport(data); else if (!signal.aborted) setFailed(true); })
      .catch(()=>{if (!signal.aborted) setFailed(true);});
    return ()=>controller.abort();
  },[accountId,attempt]);
  function row(item, detail) {
    return <li key={JSON.stringify([item.key,item.other])}>
      <Button variant="ghost" className="h-auto w-full justify-start text-left whitespace-normal" onClick={()=>openLinks(item.key)}
        title="Открыть связи" aria-haspopup="dialog">
        <span className="min-w-0 wrap-anywhere">{item.title}{item.other && " ↔ "+item.other}
          {detail && <span className="block text-muted-foreground">{detail}</span>}
        </span>
      </Button>
    </li>;
  }
  return <Drawer open mobileDrawer onOpenChange={v=>{if(!v) close();}}>
    <DrawerContent className="app-drawer--form rollapp-body">
      <DrawerSectionHeader title="Диагностика графа" description="Личные данные из включённых разделов, без фильтров графа. Нажмите на объект, чтобы изменить связи."
        endAction={<DrawerClose render={<Button size="icon" variant="outline"/>} aria-label="Закрыть"><X/></DrawerClose>}/>
      <DrawerBody className="flex flex-col gap-4">
        {failed ? <><p role="alert">Не удалось проверить граф</p><Button variant="outline" onClick={()=>retry(n=>n+1)}>Повторить</Button></> :
          !report ? <p role="status">Проверяем граф…</p> : <>
            <h2 className="font-semibold">Стратегический приоритет</h2>
            <p className="text-muted-foreground">Чем выше балл, тем крупнее цель на графе. Оценки задаются в карточке цели.</p>
            {report.ranked.length ? <ul>{report.ranked.map(item=>row(item,item.score==null?"Нет полной оценки":item.score+" из 100"))}</ul> : <p>Нет активных целей</p>}
            {Object.entries(checks).map(([key,label])=>{
              const items = report.issues[key];
              return <section key={key}>
                <h2 className="font-semibold">{label} · {items.length}</h2>
                {key==="stale" && <p className="text-muted-foreground">Учитываются изменения карточки, связанных задач и событий, добавление связей.</p>}
                {key==="deficit" && <p className="text-muted-foreground">Сравниваем выделенную сумму с бюджетами проектов. Неполные данные у целей · {report.unknownBudget}</p>}
                {key==="stale" && report.unknownActivity>0 && <p>Без даты изменений · {report.unknownActivity}</p>}
                <ul>{items.map(item=>row(item,item.days ? item.days+" дн." : item.gap ? "Не хватает минимум "+item.gap.toLocaleString("ru-RU")+" ₽" : null))}</ul>
              </section>;
            })}
          </>}
      </DrawerBody>
    </DrawerContent>
  </Drawer>;
}
