import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const todos = readFileSync(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8");
const capture = readFileSync(new URL("../src/actions/focused-flashnote-capture.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

function queueRendererBody(): string {
  return todos.slice(todos.indexOf("function renderQueueTodo"), todos.indexOf("function queueTodoKey"));
}

test("Today rows suppress source metadata and use one unified metadata wrapper", () => {
  const body = queueRendererBody();
  assert.match(body, /const meta = lead\.createDiv\("sws-queue-compact-meta"\)/);
  assert.match(body, /meta\.addClass\("sws-queue-meta"\)/);
  assert.doesNotMatch(body, /sourceLabel|sws-queue-source|text: source/);
});

test("emergency rows keep reminder inside the stable disclosure instead of adding a second metadata label", () => {
  const body = queueRendererBody();
  assert.match(body, /if \(todo\.description \|\| todo\.reminderAt \|\| children\.length > 0\)/);
  assert.doesNotMatch(body, /if \(todo\.reminderAt\) meta\.createSpan/);
  assert.match(body, /meta\.createEl\("button", \{[\s\S]*cls: "sws-todo-disclosure"/);
  assert.match(body, /reminder\.createDiv\(\{ text: todo\.reminderAt/);
  assert.doesNotMatch(body, /iconButton\(actions, details\.open \? "chevron-up"/);
  assert.match(styles, /\.smart-homepage-todo\.is-important \{[\s\S]*position:\s*relative/);
  assert.match(styles, /\.sws-queue-important-marker \{[\s\S]*position:\s*absolute[\s\S]*width:\s*3px/);
  assert.doesNotMatch(styles, /\.smart-homepage-todo\.is-daily \.sws-queue-important-marker \{[^}]*grid-column/);
});

test("emergency Quick Capture keeps one Popup parent tree and unified selector visual updates", () => {
  assert.doesNotMatch(capture, /\$selectorPopup\.Child=\$selectorPanel/);
  assert.equal((capture.match(/\$selectorPopup\.Child=\$selectorBorder/g) ?? []).length, 1);
  assert.equal((capture.match(/\$selectorBorder\.Child=\$selectorPanel/g) ?? []).length, 1);
  assert.doesNotMatch(capture, /captureEmit/);
  assert.doesNotMatch(capture, /\$selectorButton\.Content=\(\$targetLabels\[/);
  assert.match(capture, /setSelectorVisual \$script:target/);
});

test("Calendar Board day cells keep grid geometry without table-style internal borders", () => {
  const rule = styles.match(/\.sws-calendar-overview-day\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
  assert.match(rule, /box-sizing:\s*border-box/);
  assert.match(rule, /min-width:\s*0/);
  assert.match(rule, /min-height:\s*calc\(4\.2rem \+ var\(--sws-overview-week-rows, 4\) \* 1\.75rem\)/);
  assert.match(rule, /border:\s*0/);
  assert.doesNotMatch(rule, /border-inline-end|border-block-end/);
  assert.match(rule, /border-radius:\s*8px/);
  assert.match(styles, /\.sws-calendar-overview-grid\s*\{[^}]*column-gap:\s*2px;[^}]*row-gap:\s*8px/s);
});
