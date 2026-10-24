import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFocusLaunchDraft } from "../src/focus/launch-model.ts";
import { DEFAULT_FOCUS_PLAN, type FocusSource } from "../src/focus/types.ts";

test("0.20.3 release history stays archived after later releases", () => {
  const json = (file: string) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
  const archivedNotes = readFileSync(new URL("../docs/releases/0.20.3.md", import.meta.url), "utf8");
  assert.equal(json("versions.json")["0.20.3"], "1.7.2");
  assert.match(archivedNotes, /^# Smart WorkSpace 0\.20\.3\n/);
});

test("shared launcher preserves every entry source and owns an isolated editable draft", () => {
  const sources: FocusSource[] = [
    {kind:"free"},
    {kind:"todo",todoId:"todo-one",todoPath:"daily.md",projectId:"project-one"},
    {kind:"project",projectId:"project-one",projectNameSnapshot:"项目甲"},
    {kind:"weekly-focus",projectId:"project-one",weekStart:"2026-09-14",projectNameSnapshot:"项目甲"}
  ];
  for (const source of sources) {
    const plan = {...DEFAULT_FOCUS_PLAN,focusMinutes:47,longBreakEvery:6};
    const draft = createFocusLaunchDraft(source,"当前任务",plan);
    assert.deepEqual(draft.source,source);
    assert.notEqual(draft.source,source);
    assert.equal(draft.plan.focusMinutes,47);
    assert.equal(draft.plan.longBreakEvery,6);
    draft.plan.focusMinutes=52;
    assert.equal(plan.focusMinutes,47);
  }
});
