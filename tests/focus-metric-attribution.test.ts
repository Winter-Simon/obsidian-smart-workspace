import test from "node:test";
import assert from "node:assert/strict";
import { focusSourceWithMetricChoice, focusProjectMetricOptions, focusChoiceKeepsSubject, focusPickerProjects, focusPickerRecent, focusPickerMatches, type FocusTargetGroups } from "../src/focus/launch-model.ts";
import type { FocusSource } from "../src/focus/types.ts";

const project = (id: string, metric: string): FocusSource => ({kind:"project",projectId:id,metricId:metric,projectNameSnapshot:"量子力学"});
const groups: FocusTargetGroups = {
  projects:[
    {id:"project:p:metric:study",title:"量子力学 · 学习",source:project("p","study"),subject:"量子力学"},
    {id:"project:p:metric:lab",title:"量子力学 · 实验",source:project("p","lab"),subject:"量子力学"},
    {id:"project:q:metric:study",title:"其他",source:project("q","study"),subject:"其他"}
  ],
  todos:[
    {id:"todo:1:metric:study",title:"复习 · 学习",source:{kind:"todo",projectId:"p",metricId:"study",todoId:"todo1",todoPath:"Daily/a.md"},subject:"复习"},
    {id:"todo:1:metric:lab",title:"复习 · 实验",source:{kind:"todo",projectId:"p",metricId:"lab",todoId:"todo1",todoPath:"Daily/a.md"},subject:"复习"}
  ]
};

test("one metric per project is returned even when Todo and Project picker repeat it",()=>{
  assert.deepEqual(focusProjectMetricOptions(groups,"p").map(x=>x.source.metricId),["study","lab"]);
  assert.deepEqual(focusProjectMetricOptions(groups,"missing"),[]);
});
test("Todo selection retains stable todo identity and due task while binding explicit metric",()=>{
  const todo:FocusSource={kind:"todo",todoId:"todo1",projectId:"p",todoPath:"Daily/a.md",todoTitleSnapshot:"复习"};
  const selected=focusSourceWithMetricChoice(todo,project("p","lab"));
  assert.equal(selected.kind,"todo");
  assert.equal(selected.todoId,todo.todoId);
  assert.equal(selected.todoPath,todo.todoPath);
  assert.equal(selected.metricId,"lab");
  assert.equal(todo.metricId,undefined);
});
test("Weekly source retains week identity, selected metric only, and is not converted to Project",()=>{
  const weekly:FocusSource={kind:"weekly-focus",projectId:"p",weekStart:"2026-10-12",projectNameSnapshot:"量子力学"};
  const selected=focusSourceWithMetricChoice(weekly,project("p","study"));
  assert.equal(selected.kind,"weekly-focus");
  assert.equal(selected.weekStart,"2026-10-12");
  assert.equal(selected.metricId,"study");
});
test("explicitly switching to a different project switches context instead of cross-binding metric",()=>{
  const todo:FocusSource={kind:"todo",todoId:"todo1",projectId:"p",todoPath:"Daily/a.md"};
  const selected=focusSourceWithMetricChoice(todo,project("q","study"));
  assert.deepEqual(selected,project("q","study"));
});
test("switching between two Todos in one project never keeps the old Todo identity",()=>{
  const first:FocusSource={kind:"todo",todoId:"todo1",projectId:"p",todoPath:"Daily/a.md"};
  const second:FocusSource={kind:"todo",todoId:"todo2",projectId:"p",todoPath:"Daily/b.md",metricId:"lab"};
  const selected=focusSourceWithMetricChoice(first,second);
  assert.deepEqual(selected,second);
  assert.equal(focusChoiceKeepsSubject(first,second),false);
  assert.equal(focusChoiceKeepsSubject(first,project("p","lab")),true);
  assert.equal(focusChoiceKeepsSubject(project("p","study"),project("p","lab")),true);
});
test("compact picker displays one project row for several metric targets", () => {
  const projects=focusPickerProjects(groups.projects);
  assert.equal(projects.length,2);
  assert.equal(projects[0].title,"量子力学");
  assert.deepEqual(projects[0].choices.map(c=>c.source.metricId),["study","lab"]);
});
test("recent choices resolve only valid archived target IDs and remain in history order", () => {
  const recents=focusPickerRecent({...groups,recentIds:["deleted","project:p:metric:lab","todo:1:metric:study","project:q:metric:study"]});
  assert.deepEqual(recents.map(c=>c.id),["project:p:metric:lab","todo:1:metric:study","project:q:metric:study"]);
  assert.deepEqual(focusPickerRecent(groups),[]);
});
test("picker search matches project name, target or metadata ignoring case and surrounding space", () => {
  assert.equal(focusPickerMatches("  实验  ","量子力学","实验操作"),true);
  assert.equal(focusPickerMatches("LEARN","learning"),true);
  assert.equal(focusPickerMatches("未知","量子力学","理论"),false);
});
