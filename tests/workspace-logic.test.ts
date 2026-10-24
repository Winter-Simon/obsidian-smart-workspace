import test from "node:test";
import assert from "node:assert/strict";
import { calculateDailySuggestion, classifyPressure, deriveExecutionSummary, executionDelta, upsertProjectLogBlock } from "../src/data/workspace-logic.ts";

test("今日建议按剩余执行日计算并区分整数与小数指标", () => {
  assert.equal(calculateDailySuggestion(9, 40, 15, true), 3);
  assert.equal(calculateDailySuggestion(4.5, 30, 15, false), 1.7);
  assert.equal(calculateDailySuggestion(9.95, 10, 20, false), 0.1);
  assert.equal(calculateDailySuggestion(40, 40, 15, true), null);
});

test("项目压力边界使用百分点", () => {
  assert.equal(classifyPressure(15), "超前");
  assert.equal(classifyPressure(5), "稍快");
  assert.equal(classifyPressure(-5), "稍慢");
  assert.equal(classifyPressure(-15), "迟滞");
});

test("项目执行状态完全由实际量推导", () => {
  assert.deepEqual(deriveExecutionSummary([{ current: 0, total: 3 }, { current: 0, total: 1 }]), { status: "未开始", percent: 0 });
  assert.equal(deriveExecutionSummary([{ current: 2, total: 3 }, { current: 1, total: 1 }]).status, "部分完成");
  assert.equal(deriveExecutionSummary([{ current: 3, total: 3 }, { current: 1, total: 1 }]).status, "完成");
  assert.equal(deriveExecutionSummary([{ current: 5, total: 3 }, { current: 1, total: 1 }]).status, "超额完成");
});

test("实际量修正只产生新旧差值", () => {
  assert.equal(executionDelta(0, 2), 2);
  assert.equal(executionDelta(2, 1), -1);
  assert.equal(executionDelta(5, 5), 0);
});

test("同日同类项目日志为幂等更新而非重复追加", () => {
  const first = upsertProjectLogBlock("---\n项目类型: 阅读\n---\n", "2026-08-16", "启", ["决策：编入今日"]);
  const second = upsertProjectLogBlock(first, "2026-08-16", "启", ["决策：调整后编入"]);
  assert.equal((second.match(/## 2026-08-16/g) ?? []).length, 1);
  assert.equal((second.match(/- 启：/g) ?? []).length, 1);
  assert.match(second, /决策：调整后编入/);
  assert.doesNotMatch(second, /决策：编入今日/);
});

test("收卷末记录可原位更新且不重复日期节点", () => {
  const first = upsertProjectLogBlock("# 项目日志\n\n## 2026-08-16\n\n- 启：\n  - 决策：编入今日\n", "2026-08-16", "末", ["输入实际完成：5章", "状态：超额完成"]);
  const second = upsertProjectLogBlock(first, "2026-08-16", "末", ["输入实际完成：4章", "状态：超额完成"]);
  assert.equal((second.match(/## 2026-08-16/g) ?? []).length, 1);
  assert.equal((second.match(/- 末：/g) ?? []).length, 1);
  assert.match(second, /输入实际完成：4章/);
  assert.doesNotMatch(second, /输入实际完成：5章/);
});
