import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const css=readFileSync(new URL("../styles.css",import.meta.url),"utf8");
const style=css.slice(css.lastIndexOf("/* Today V15.5 — shared reading rhythm"));
test("same inherited font, identical comfortable titles",()=>{
  assert.ok(style.length>3000);
  assert.match(style,/\.sws-project-action-title,\s*\.smart-workspace-dispatch-board \.sws-today-queue[\s\S]*?font-size: 16px;\s*font-weight: 500/);
  assert.match(style,/font-family: var\(--sws-font-body, var\(--font-interface\)\)/);
  assert.match(style,/\.sws-today-project-run-header,[\s\S]*?font-size: 13px;\s*font-weight: 450/);
  assert.match(style,/font-size: 17px;\s*font-weight: 600/);
});
test("row lead recovers hidden ordinal column, keeps drag accessibility and compact action rail",()=>{
  assert.match(style,/grid-template-columns: 12px 20px minmax\(0, 1fr\)/);
  assert.match(style,/--sws-todo-focus-rail: 68px/);
  assert.match(style,/--sws-todo-disclosure-rail: 36px/);
  assert.match(style,/--sws-todo-rail-gap: 6px/);
  assert.match(style,/\.smart-homepage-todo-actions \{[\s\S]*?gap: 8px/);
  assert.match(style,/@media \(pointer: coarse\) \{/);
  assert.match(style,/grid-template-columns: 22px 20px minmax\(0, 1fr\)/);
  assert.match(style,/min-height: 40px/);
  assert.doesNotMatch(style,/transform: scale|translateY/);
});
