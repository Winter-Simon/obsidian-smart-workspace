import test from "node:test";
import assert from "node:assert/strict";
import { createDecisionStableId, resolveDecisionSource } from "../src/data/decision-identity.ts";

test("决议稳定 ID 使用独立命名空间", () => {
  assert.equal(createDecisionStableId(() => "ABC-123"), "decision-abc-123");
});

test("决议来源优先精确路径，重复 ID 无路径时不猜测", () => {
  const decisions = [
    { id: "decision-1", path: "决议/A.md", title: "A" },
    { id: "decision-1", path: "决议/B.md", title: "B" }
  ];
  assert.equal(resolveDecisionSource(decisions, "decision-1", "决议/B"), decisions[1]);
  assert.equal(resolveDecisionSource(decisions, "decision-1", ""), null);
});
