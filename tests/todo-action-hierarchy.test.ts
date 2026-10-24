import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const renderer = readFileSync(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

test("Today Todo 使用结构轨、专注轨与整行上下文菜单，而不是桌面常驻省略号", () => {
  assert.match(renderer, /const meta = lead\.createDiv\("sws-queue-compact-meta"\)/);
  assert.match(renderer, /meta\.createEl\("button", \{[\s\S]*cls: "sws-todo-disclosure"/);
  assert.match(renderer, /disclosureLabel = children\.length \? `\$\{children\.length\} 子待办` : "详情"/);
  assert.match(renderer, /iconButton\(actions, "play", `开始专注：\$\{todo\.text\}`\)/);
  assert.doesNotMatch(renderer, /createSpan\(\{ text: "专注", cls: "sws-todo-focus-label" \}\)/);
  assert.match(renderer, /row\.addEventListener\("contextmenu"/);
  assert.match(renderer, /event\.key === "ContextMenu" \|\| \(event\.shiftKey && event\.key === "F10"\)/);
  assert.match(renderer, /buildQueueMenu[\s\S]*setTitle\("开始专注"\)/);
  assert.match(renderer, /if \(!readonly && shouldRenderExplicitQueueMenu\(\)\)[\s\S]*sws-todo-touch-menu/);
  assert.doesNotMatch(renderer, /iconButton\(actions, details\.open \? "chevron-up"/);
  const queueRenderer = renderer.slice(renderer.indexOf("function renderQueueTodo"), renderer.indexOf("function queueTodoKey"));
  assert.doesNotMatch(queueRenderer, /sws-mainline-badge/);
  assert.match(renderer, /details\.open = true/);
  assert.match(renderer, /sws-todo-detail-motion/);
  assert.doesNotMatch(queueRenderer, /details\.getBoundingClientRect\(\)|details\.scrollHeight|details\.animate\(\[/);
  assert.match(styles, /\.sws-todo-detail-motion \{[\s\S]*grid-template-rows:\s*0fr[\s\S]*150ms cubic-bezier\(\.2,\.8,\.2,1\)/);
  assert.match(styles, /data-sws-detail-target="true"[\s\S]*grid-template-rows:\s*1fr/);
});

test("Narrow Today pane keeps quantity child fields aligned on their own row", () => {
  const body = renderer.slice(renderer.indexOf("function renderManualSubTodo"), renderer.indexOf("function renderManualQuantity"));
  assert.match(body, /const row = parent\.createDiv\(`smart-homepage-subtodo/);
  assert.match(body, /renderManualQuantity\(plugin, quantityControls, owner, child/);
  assert.match(body, /row\.createDiv\("smart-workspace-quantity-child-controls"\)/);
  const narrow = styles.slice(styles.indexOf("/* Keep every child quantity aligned"), styles.indexOf(".smart-homepage-quantity {\n  display: inline-flex;", styles.indexOf("/* Keep every child quantity aligned")));
  assert.match(narrow, /@container \(max-width: 560px\)/);
  assert.match(narrow, /grid-template-columns: auto minmax\(0, 1fr\) max-content auto/);
  assert.match(narrow, /\.smart-homepage-quantity \{\s*grid-column: 3;\s*grid-row: 1/);
  assert.match(narrow, /\.smart-homepage-todo-actions \{\s*grid-column: 4;\s*grid-row: 1/);
  assert.doesNotMatch(narrow, /grid-row: 2|grid-column: 2;\s*grid-row: 2/);
  const compact = styles.slice(styles.indexOf("/* A three-digit child entry"), styles.indexOf(".smart-workspace-review-panel +", styles.indexOf("/* A three-digit child entry")));
  assert.match(compact, /\.smart-homepage-subtodo\.has-quantity \.smart-workspace-quantity-editor > input\[type="number"\] \{[\s\S]*?width: 50px;[\s\S]*?flex: 0 0 50px/);
  assert.match(compact, /\.smart-homepage-subtodo\.has-quantity \.smart-workspace-quantity-controls \{\s*flex-wrap: nowrap;\s*white-space: nowrap/);
  assert.match(compact, /\.smart-homepage-subtodo\.has-quantity \.smart-homepage-todo-lead > input\[type="checkbox"\] \{ margin-top: 0; \}/);
});

test("Today Todo 的重要星标立即响应并支持失败回滚，展开箭头提供大触控区", () => {
  const body = renderer.slice(renderer.indexOf("function renderQueueTodo"), renderer.indexOf("function queueTodoKey"));
  assert.match(body, /iconButton\(actions, "star", todo\.important \? "取消重要" : "列为重要"\)/);
  assert.match(body, /star\.setAttr\("aria-pressed", String\(important\)\)/);
  assert.match(body, /star\.addEventListener\("click", async \(event\) => \{[\s\S]*paintStar\(requested\);[\s\S]*await plugin\.setTodoImportant\(todo, requested\)/);
  assert.match(body, /if \(row\.isConnected\) paintStar\(previous\)/);
  assert.match(body, /if \(readonly \|\| starPending\) return/);
  assert.match(body, /star\.hidden = todo\.completed/);
  assert.match(renderer, /if \(flag\) flag\.hidden = requested/);
  assert.match(renderer, /const previewImportance = \(row: HTMLElement, todo: TodayTodo, important: boolean\)/);
  assert.match(renderer, /insertByRank\(list, row, important\);[\s\S]*syncActiveOrdinals\(\);[\s\S]*syncQueueGrouping\(\)/);
  assert.match(renderer, /actions\.insertBefore\(button, actions\.querySelector\("\.sws-todo-important-action"\)/);
  assert.doesNotMatch(body, /expand\.createSpan\(\{ text: disclosureLabel/);
  assert.match(body, /setIcon\(expandIcon, expanded \? "chevron-up" : "chevron-down"\)/);
  assert.match(body, /title: initiallyExpanded \? `收起\$\{disclosureLabel\}` : `展开\$\{disclosureLabel\}`/);
  assert.match(styles, /\.sws-today-queue \.sws-todo-important-action \{[\s\S]*?width: 30px;[\s\S]*?height: 28px;/);
  assert.match(styles, /\.sws-today-queue \.smart-homepage-todo:not\(\.is-project\) \.sws-queue-meta:empty \{[\s\S]*?display: flex;/);
  assert.match(styles, /\.sws-today-queue \.smart-homepage-todo:not\(\.is-project\) \.sws-todo-disclosure \{[\s\S]*?min-width: 44px;[\s\S]*?height: 42px;[\s\S]*?justify-content: center;[\s\S]*?background: transparent;/);
  assert.match(styles, /\.sws-todo-disclosure-icon svg \{[\s\S]*?width: 20px;[\s\S]*?height: 20px;/);
});

test("Today Todo 右侧形成固定纵向轨，Focus 由左侧显现且 disclosure 保持最右", () => {
  assert.match(styles, /--sws-todo-focus-rail:\s*6\.5rem/);
  assert.match(styles, /--sws-todo-disclosure-rail:\s*2\.75rem/);
  assert.match(styles, /\.sws-queue-meta \{[\s\S]*position:\s*absolute;[\s\S]*inset-inline-end:\s*0/);
  assert.match(styles, /\.smart-homepage-todo-actions \{[\s\S]*inset-inline-end:\s*calc\(var\(--sws-todo-disclosure-rail\) \+ var\(--sws-todo-rail-gap\)\)[\s\S]*opacity:\s*0/);
  assert.match(styles, /:hover \.smart-homepage-todo-actions,[\s\S]*:focus-visible \.smart-homepage-todo-actions,[\s\S]*:has\(\.sws-todo-focus-action:focus-visible\) \.smart-homepage-todo-actions[\s\S]*transform:\s*none/);
  assert.match(styles, /\.sws-queue-meta \{[\s\S]*?inset-inline-end:\s*0;[\s\S]*?top:\s*0;[\s\S]*?height:\s*42px;/);
  assert.match(styles, /\.smart-homepage-todo-actions \{[\s\S]*?top:\s*0;[\s\S]*?height:\s*42px;/);
  // Other features may append their own 560px container styles after Today.
  // Find the actual narrow Today rule rather than assuming it is last in CSS.
  const narrowMeta = [...styles.matchAll(/@container \(max-width: 560px\)/g)]
    .map((match) => /\.sws-queue-meta \{([^}]+)\}/.exec(styles.slice(match.index, match.index + 5000))?.[1] ?? "")
    .find((rule) => /grid-row:\s*1/.test(rule) && /position:\s*absolute/.test(rule)) ?? "";
  assert.doesNotMatch(narrowMeta, /position:\s*static/);
  assert.match(narrowMeta, /position:\s*absolute/);
  assert.match(narrowMeta, /grid-row:\s*1/);
  assert.match(narrowMeta, /inset-inline-end:\s*0/);
  assert.doesNotMatch(styles, /\.smart-homepage-todo:not\(\.is-project\):focus-within \.smart-homepage-todo-actions/);
  assert.match(styles, /@media \(pointer: coarse\)[\s\S]*pointer-events:\s*auto/);
});
