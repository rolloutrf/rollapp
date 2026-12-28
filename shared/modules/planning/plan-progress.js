import { contributes } from "./strategy.js";

// Count each child once. A resource or a conflicting item is never a milestone.
export function attachProgress(entities, edges, tasks, plans) {
  const children = new Map();
  for (const {source,target,relation} of edges) {
    if (!contributes(relation)) continue;
    const a = entities.get(source), b = entities.get(target);
    for (const [parent, child] of [[a,b],[b,a]]) {
      if (!((parent.kind === "goal" && child.kind === "project") ||
          (parent.kind === "project" && ["task","event"].includes(child.kind)))) continue;
      if (!children.has(parent.key)) children.set(parent.key, new Set());
      children.get(parent.key).add(child);
    }
  }
  const details = new Map(plans.map(row=>[row.entity_key,row.details]));
  for (const task of tasks) {
    const node = entities.get("task:"+task.id);
    if (node) node.progress = task.completed ? 100 : 0;
  }
  for (const kind of ["project","goal"]) for (const node of entities.values()) {
    if (node.kind !== kind) continue;
    const info = details.get(node.key);
    const parts = [...(children.get(node.key) || [])];
    if (parts.length) {
      node.progress = Math.floor(parts.reduce((sum,p)=>sum+p.progress,0)/parts.length);
      node.progressCount = parts.length;
    } else if (kind === "goal") node.progress = info?.progress ?? 0;
    else if (info?.status === "done") node.progress = 100;
    else {
      const stages = info?.stages || [];
      node.progress = stages.length ? Math.floor(100*stages.filter(s=>s.done).length/stages.length) : 0;
    }
  }
}
