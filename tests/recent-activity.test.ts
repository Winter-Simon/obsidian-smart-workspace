import test from "node:test";
import assert from "node:assert/strict";
import { parseProjectRecentActivity, parseProjectLogs } from "../src/data/dossier-logic.ts";

test("parseProjectRecentActivity 识别最新执行块与最近日志", () => {
  const content = `# 项目日志

## 2026-08-18

- 启：
  - 决策：编入今日

## 2026-08-20

- 执行：
  - 时间：11:20
  - 指标：输入
  - 变化：+0.5h

- 末：
  - 输入实际完成：3章
  - 状态：部分完成
`;
  const recent = parseProjectRecentActivity(content);
  assert.ok(recent.execution);
  assert.equal(recent.execution.date, "2026-08-20");
  assert.equal(recent.execution.time, "11:20");
  assert.equal(recent.execution.delta, "输入 +0.5h");
  assert.ok(recent.log);
  assert.equal(recent.log.date, "2026-08-20");
  assert.equal(recent.log.label, "末");
});

test("parseProjectRecentActivity 同日多个执行块只取最新", () => {
  const content = `# 项目日志

## 2026-08-20

- 执行：
  - 时间：09:00
  - 指标：输入
  - 变化：+0.2h

- 执行：
  - 时间：14:30
  - 指标：输入
  - 变化：+0.8h
`;
  const recent = parseProjectRecentActivity(content);
  assert.ok(recent.execution);
  assert.equal(recent.execution.time, "14:30");
  assert.equal(recent.execution.delta, "输入 +0.8h");
});

test("parseProjectRecentActivity 老项目无执行记录时返回 null", () => {
  const content = `# 项目日志

## 2026-08-18

- 启：
  - 决策：编入今日
`;
  const recent = parseProjectRecentActivity(content);
  assert.equal(recent.execution, null);
  assert.ok(recent.log);
  assert.equal(recent.log.label, "启");
});

test("parseProjectRecentActivity 排除执行，只统计启末审议", () => {
  const content = `# 3 项目日志

## 3.1 2026-08-20

- 执行：
  - 时间：10:00
  - 指标：输入
  - 变化：+1h

- 重新提请：
  - 原决策：今日不推进
`;
  const recent = parseProjectRecentActivity(content);
  assert.ok(recent.log);
  assert.equal(recent.log.label, "重新提请");
  assert.ok(recent.execution);
});

test("parseProjectRecentActivity 解析仍兼容编号标题", () => {
  const content = `# 3 项目日志

## 3.1 2026-08-20

- 执行：
  - 时间：11:20
  - 指标：输入
  - 变化：+0.5h
`;
  const logs = parseProjectLogs(content);
  assert.equal(logs.length, 1);
  const recent = parseProjectRecentActivity(content);
  assert.ok(recent.execution);
  assert.equal(recent.execution.time, "11:20");
});
