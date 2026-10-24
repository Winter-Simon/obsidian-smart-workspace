import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("weekly note action is a plus or pencil icon with accessible contextual label", () => {
  const calendar = source("../src/render/calendar.ts");
  const note = calendar.slice(calendar.indexOf('const note = right.createEl("section"'), calendar.indexOf("return compactWeekRangeLabel(weekStart);", calendar.indexOf('const note = right.createEl("section"')));
  assert.match(note, /const label = plan\.note \? "编辑本周一句话" : "写下本周一句话"/);
  assert.match(note, /"aria-label": label, title: label/);
  assert.match(note, /setIcon\(noteAction, plan\.note \? "pencil" : "plus"\)/);
  assert.match(note, /plugin\.openWeeklyNoteModal\(weekStart, plan\.note \?\? ""\)/);
  assert.doesNotMatch(note, /"\+ 写一句"|"✎ 编辑"/);
});

test("weekly mainline hero is removed, while the calendar node expander remains accessible", () => {
  const calendar = source("../src/render/calendar.ts");
  assert.doesNotMatch(calendar, /titleLine.createEl\("h3", \{ text: "本周主线" \}/);
  assert.doesNotMatch(calendar, /sws-weekly-hero-icon|sws-weekly-focus-add/);
  assert.match(calendar, /setIcon\(toggle, "chevron-down"\)/);
  assert.match(calendar, /toggle\.setAttr\("aria-expanded", String\(nodesExpanded\)\)/);
  assert.match(calendar, /setIcon\(toggle, nodesExpanded \? "chevron-up" : "chevron-down"\)/);
});
test("redundant subtodo edit is an accessible small icon while destructive operation stays explicit", () => {
  const modal = source("../src/actions/modals.ts");
  const css = source("../styles.css");
  assert.match(modal, /className/); // module is unchanged apart from local row control
  assert.match(modal, /cls: "sws-todo-child-edit-action"/);
  assert.match(modal, /setIcon\(edit, "pencil"\)/);
  assert.match(modal, /"aria-label": `编辑子待办：\$\{child\.title\}`/);
  assert.match(modal, /row\.createEl\("button", \{ text: "删除" \}\)/);
  assert.match(css, /\.sws-week-card-heading \.sws-week-icon-action/);
  assert.match(css, /\.sws-todo-child-draft \.sws-todo-child-edit-action/);
});
