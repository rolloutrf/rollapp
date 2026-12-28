import test from "node:test";
import assert from "node:assert/strict";
import {attachProgress} from "./plan-progress.js";
import {namedEntity} from "./entity-links.js";

test("projects average tasks, goals average projects, resources do not count",()=>{
  const nodes = new Map(["goal:g","project:a","project:b","task:1","task:2","task:3"].map(key=>[key,{key,kind:key.split(":")[0]}]));
  const edges = [
    ["goal:g","project:a","related"],["project:b","goal:g","helps"],
    ["task:1","project:a","part"],["project:a","task:2","related"],
    ["task:3","project:a","requires"],["project:b","task:3","conflicts"]
  ].map(([source,target,relation])=>({source,target,relation}));
  attachProgress(nodes,edges,[{id:1,completed:true},{id:2,completed:false},{id:3,completed:false}],
    [{entity_key:"project:b",details:{stages:[{done:true}]}}]);
  assert.equal(nodes.get("project:a").progress,50);
  assert.equal(nodes.get("project:b").progress,100);
  assert.equal(nodes.get("goal:g").progress,75);
  assert.equal(namedEntity("value:Свобода").kind,"value");
  assert.equal(namedEntity("result:Отчёт").kind,"result");
});
