import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { parseTodayTodosCore } from "../src/data/todo-parse.ts";

test("决议草案业务链源码已退场", () => {
  assert.equal(existsSync(new URL("../src/data/decision-drafts.ts", import.meta.url)), false);
  assert.equal(existsSync(new URL("../src/actions/draft-modals.ts", import.meta.url)), false);
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.doesNotMatch(main, /decision-drafts|draft-modals|DecisionDraft|createDecisionDraft|loadDecisionDrafts/);
});

test("旧草案文件仅作为 legacy 兼容被跳过，旧调查待办降级为普通待办", () => {
  const health = readFileSync(new URL("../src/data/health-check.ts", import.meta.url), "utf8");
  const todoParse = readFileSync(new URL("../src/data/todo-parse.ts", import.meta.url), "utf8");
  assert.match(health, /type\s*===\s*"决议草案"[\s\S]*continue/);
  assert.match(todoParse, /草案调查ID/);
  const todos = parseTodayTodosCore("# 2 待办\n\n- [ ] 访谈甲\n    - 任务来源：[[决议/旧草案]]\n    - 草案调查ID：INV-001\n", "待办", { path: "日记/2026-09-01.md", basename: "2026-09-01" });
  assert.equal(todos[0]?.source, "ordinary");
  assert.equal(todos[0]?.sourcePath, "");
  assert.equal(todos[0]?.draftInvestigationId, "");
});
