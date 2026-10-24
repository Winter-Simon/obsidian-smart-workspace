import test from "node:test";
import assert from "node:assert/strict";
import { parseProjectLogs } from "../src/data/dossier-logic.ts";

test("项目案卷按日期读取启末记录并倒序展示", () => {
  const logs = parseProjectLogs(`# 项目日志

## 2026-08-15

- 启：
  - 输入建议：3章
  - 决策：编入今日
  - 输入编入：3章

- 末：
  - 输入实际完成：2章
  - 输入计划完成率：67%
  - 状态：部分完成

## 2026-08-16

- 启：
  - 输入建议：2章
  - 输出建议：1篇
  - 决策：调整后编入
  - 输入调整后：1章
  - 输出调整后：1篇

- 末：
  - 输入实际完成：1章
  - 输出实际完成：1篇
  - 状态：完成
`);
  assert.equal(logs.length, 2);
  assert.equal(logs[0].date, "2026-08-16");
  assert.equal(logs[0].suggested, "2章 / 1篇");
  assert.equal(logs[0].scheduled, "1章 / 1篇");
  assert.equal(logs[0].actual, "1章 / 1篇");
  assert.equal(logs[0].decision, "调整后编入");
  assert.equal(logs[1].rate, "67%");
});

test("没有项目日志时返回空列表", () => {
  assert.deepEqual(parseProjectLogs("# 正文\n\n没有日志。"), []);
});
