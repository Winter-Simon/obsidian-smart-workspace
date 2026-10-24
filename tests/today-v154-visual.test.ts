import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css=readFileSync(new URL("../styles.css",import.meta.url),"utf8");
const todo=readFileSync(new URL("../src/render/modules/todos.ts",import.meta.url),"utf8");
const workspace=readFileSync(new URL("../src/render/workspace.ts",import.meta.url),"utf8");
const v=css.slice(css.indexOf("/* Today V15.4 — reduce visual noise"));

test("v15.4 only scopes queue changes to Today and hides ordinal visually without removing drag or keyboard operations",()=>{
  assert.ok(v.length>3500);
  assert.match(v,/\.sws-today-queue.*\.sws-queue-order \{\s*display: none/);
  assert.match(v,/\.sws-queue-drag-handle/);
  assert.match(v,/\.smart-homepage-todo\.is-ordinary-start::before \{\s*display: none/);
  assert.match(v,/:focus-visible/);
  assert.match(v,/@media \(hover: none\), \(pointer: coarse\)/);
  assert.match(todo,/sequence\.createSpan\(\{ text: String\(order\)/);
  assert.match(todo,/attachQueueLiveDrag\(list/);
  assert.match(todo,/event\.altKey/);
  assert.match(todo,/aria-label.*完成 \$\{todo\.text\}/);
});
test("queue remains legible with reserved interaction affordances and no geometry-changing animations",()=>{
  assert.match(v,/min-height: 54px/);
  assert.match(v,/\.smart-homepage-todo-actions \{\s*opacity: \.82/);
  assert.doesNotMatch(todo,/createSpan\(\{ text: "专注", cls: "sws-todo-focus-label" \}\)/);
  assert.match(v,/\.sws-todo-focus-label \{\s*display: none !important/);
  assert.match(v,/\.sws-todo-important-action\.is-important \{\s*color: var\(--interactive-accent\)/);
  assert.match(v,/\.sws-todo-disclosure:is\(:hover,:focus-visible\)/);
  assert.doesNotMatch(v,/transform: translate|transform: scale/);
});
test("only mainline empty state shrinks; selected mainline keeps full visual",()=>{
  assert.match(v,/\.sws-mainline-rail\.is-empty \{\s*min-height: 136px/);
  assert.match(v,/\.sws-mainline-rail\.is-empty \.sws-daily-cosmos-svg/);
  assert.match(workspace,/sws-mainline-rail\$\{data\.mainline \? " has-mainline" : " is-empty"\}/);
  assert.match(workspace,/renderDailyCosmos\(/);
  assert.doesNotMatch(v,/\.sws-mainline-rail\.has-mainline \{\s*min-height:/);
});
