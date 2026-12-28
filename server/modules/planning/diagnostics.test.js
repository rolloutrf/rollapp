import test from "node:test";
import assert from "node:assert/strict";
import {diagnose} from "./diagnostics.js";
import {strategicScore} from "../../../shared/modules/planning/strategy.js";

test("score requires four ratings and reverses cost",()=>{
  const high={impact:"5",alignment:"5",urgency:"5",effort:"1"};
  assert.equal(strategicScore(high),100);
  assert.equal(strategicScore({...high,effort:"5"}),75);
  assert.equal(strategicScore({...high,effort:""}),null);
  assert.equal(strategicScore({impact:"1",alignment:"1",urgency:"1",effort:"5"}),0);
});

test("six checks distinguish conflicts, resources, completed tasks and missing estimates",()=>{
  const now=Date.now(), old=new Date(now-31*86400000);
  const keys=["goal:a","goal:b","project:a","project:b","task:a","task:b","task:done","project:archived"];
  const entities=new Map(keys.map(key=>[key,{key,title:key,kind:key.split(":")[0],progress:key==="task:done"?100:0}]));
  const edges=[["goal:a","project:a","part"],["goal:b","goal:a","conflicts"],["goal:b","project:b","requires"],
    ["task:a","project:a","helps"],["goal:b","project:archived","related"]].map(([source,target,relation])=>({source,target,relation}));
  const plans=keys.map(entity_key=>({entity_key,updated_at:old,details:{allocation:25,budget:50},archived:entity_key.endsWith("archived")}));
  const run=()=>diagnose(entities,edges,plans,[{id:"a",updated_at:new Date(now)}],[],now);
  const {issues}=run();
  for(const [key,group] of Object.entries(issues)) assert.equal(group.length,1,key);
  assert.equal(issues.orphanTasks[0].key,"task:b");
  assert.equal(issues.stale[0].key,"project:b");
  assert.equal(issues.deficit[0].gap,25);
  plans[0].details.allocation=null;
  assert.equal(run().unknownBudget,1);
  assert.equal(run().issues.deficit.length,0);
});
