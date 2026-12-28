import { contributes } from "../../../shared/modules/planning/strategy.js";

export function diagnose(entities, edges, plans, tasks, stored, now = Date.now()) {
  const rows = new Map(plans.map(row=>[row.entity_key,row]));
  const active = new Map([...entities].filter(([key])=>!rows.get(key)?.archived));
  const adjacent = new Map();
  const issues = {missingProjects:[], missingTasks:[], orphanTasks:[], conflicts:[], stale:[], deficit:[]};
  const ranked = [];
  const updated = new Map(tasks.map(t=>["task:"+t.id,Date.parse(t.updated_at)]));
  const linked = new Map();
  for (const {source,target,created_at} of stored) {
    if (!active.has(source) || !active.has(target)) continue;
    for (const key of [source,target]) linked.set(key, Math.max(linked.get(key)||0,Date.parse(created_at)));
  }
  for (const {source,target,relation} of edges) {
    const a = active.get(source), b = active.get(target);
    if (!a || !b) continue;
    if (relation === "conflicts" && a.kind === "goal" && b.kind === "goal")
      issues.conflicts.push({...a, other:b.title});
    if (!contributes(relation)) continue;
    for (const [from,to] of [[a,b],[b,a]]) {
      if (!adjacent.has(from.key)) adjacent.set(from.key,[]);
      adjacent.get(from.key).push(to);
    }
  }
  const projectsWithGoals = new Set();
  for (const node of active.values()) if (node.kind==="project" &&
    adjacent.get(node.key)?.some(n=>n.kind==="goal")) projectsWithGoals.add(node.key);
  let unknownBudget = 0, unknownActivity = 0;
  for (const node of active.values()) {
    const {kind,key} = node;
    const row = rows.get(key);
    if (node.progress === 100 || row?.details.status === "done") continue;
    const neighbors = adjacent.get(key)||[];
    if (kind === "goal") {
      ranked.push(node);
      const projects = neighbors.filter(n=>n.kind==="project");
      if (!projects.length) { issues.missingProjects.push(node); continue; }
      const limit = row?.details.allocation;
      const amounts = projects.map(p=>rows.get(p.key)?.details.budget);
      if (limit == null || amounts.some(n=>n==null)) unknownBudget++;
      if (limit != null) {
        const gap = amounts.reduce((sum,n)=>sum+Math.round((n??0)*100),0)-Math.round(limit*100);
        if (gap>0) issues.deficit.push({...node,gap:gap/100});
      }
    } else if (kind === "project") {
      const work = neighbors.filter(n=>["task","event"].includes(n.kind));
      if (!work.length) issues.missingTasks.push(node);
      const last = work.reduce((time,n)=>Math.max(time,updated.get(n.key)||0),
        Math.max(Date.parse(row?.updated_at)||0,linked.get(key)||0));
      if (!last) unknownActivity++;
      else if (now-last>30*86400000) issues.stale.push({...node,days:Math.floor((now-last)/86400000)});
    } else if (kind === "task" && !neighbors.some(n=>n.kind==="goal" || projectsWithGoals.has(n.key))) {
      issues.orphanTasks.push(node);
    }
  }
  ranked.sort((a,b)=>(b.score??-1)-(a.score??-1) || a.title.localeCompare(b.title,"ru"));
  return {issues,ranked,unknownBudget,unknownActivity};
}
