import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const todos = readFileSync(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

test("0.17 Today Daily rows expose a stable sequence track and no moving lead grid", () => {
  const body = todos.slice(todos.indexOf("function renderQueueTodo"), todos.indexOf("function sourceLabel"));
  assert.match(body, /const sequence = lead\.createSpan\(\{ cls: "sws-queue-sequence"/);
  assert.match(body, /sequence\.createSpan\(\{ text: "⠿", cls: "sws-queue-drag-handle"/);
  assert.match(body, /sequence\.createSpan\(\{ text: String\(order\)\.padStart\(2, "0"\), cls: "sws-queue-order"/);
  assert.match(styles, /\.smart-homepage-todo:is\(\.is-daily, \.is-important\) \.smart-homepage-todo-main \{[\s\S]*grid-template-columns: 1\.7rem 1\.35rem minmax\(0, 1fr\) minmax\(6rem, auto\) auto/);
  assert.match(styles, /\.smart-homepage-todo:is\(\.is-daily, \.is-important\) \.smart-homepage-todo-identity,[\s\S]*\.smart-homepage-todo:is\(\.is-daily, \.is-important\) \.smart-homepage-todo-lead \{[\s\S]*display: contents/);
  assert.match(styles, /\.smart-homepage-todo:is\(\.is-daily, \.is-important\) \.sws-queue-compact-meta \{[\s\S]*grid-column: 4/);
  assert.match(styles, /\.smart-homepage-todo:is\(\.is-daily, \.is-important\) \.smart-homepage-todo-actions \{[\s\S]*grid-column: 5/);
  assert.doesNotMatch(styles, /\.smart-homepage-todo\.is-daily \.smart-homepage-todo-lead \{[\s\S]*display: grid/);
});
