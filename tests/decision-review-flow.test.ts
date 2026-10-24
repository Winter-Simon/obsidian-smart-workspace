import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  decisionReviewNeedsFollowUp,
  decisionReviewValidationMessage,
  decisionStatusForReviewConclusion,
  recommendDecisionReviewConclusion
} from "../src/data/decision-review.ts";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("decision review recommendation is advisory and follows execution/effect severity", () => {
  assert.equal(recommendDecisionReviewConclusion("", ""), "");
  assert.equal(recommendDecisionReviewConclusion("完全落实", "优秀"), "继续执行");
  assert.equal(recommendDecisionReviewConclusion("基本落实", "一般"), "继续执行");
  assert.equal(recommendDecisionReviewConclusion("部分落实", "一般"), "调整执行");
  assert.equal(recommendDecisionReviewConclusion("未落实", "不佳"), "暂停执行");
});

test("decision review only requires narrative when the assessment is abnormal", () => {
  assert.equal(decisionReviewNeedsFollowUp({ execution: "完全落实", effect: "良好", conclusion: "继续执行" }), false);
  assert.equal(decisionReviewNeedsFollowUp({ execution: "部分落实", effect: "良好", conclusion: "继续执行" }), true);
  assert.equal(decisionReviewNeedsFollowUp({ execution: "完全落实", effect: "不佳", conclusion: "继续执行" }), true);
  assert.equal(decisionReviewNeedsFollowUp({ execution: "完全落实", effect: "良好", conclusion: "修订决议" }), true);
});

test("decision review validation reports missing fields and accepts arbitrary fill order", () => {
  const base = { execution: "未落实", effect: "一般", conclusion: "调整执行", problem: "", followUp: "" };
  assert.equal(decisionReviewValidationMessage(base), "还需补充问题和后续处理。");
  assert.equal(decisionReviewValidationMessage({ ...base, problem: "资源不足" }), "还需补充后续处理。");
  assert.equal(decisionReviewValidationMessage({ ...base, problem: "资源不足", followUp: "重新拆分任务" }), "判断完整，可以确认审议。");
  assert.equal(decisionReviewValidationMessage({ ...base, effect: "", conclusion: "", problem: "", followUp: "" }), "还需选择效果评价、审查结论；补充问题和后续处理。");
  assert.equal(decisionReviewValidationMessage({ execution: "完全落实", effect: "良好", conclusion: "继续执行", problem: "", followUp: "" }), "判断完整，可以确认审议。");
});

test("pause and abolish conclusions change decision lifecycle status", () => {
  assert.equal(decisionStatusForReviewConclusion("继续执行"), null);
  assert.equal(decisionStatusForReviewConclusion("调整执行"), null);
  assert.equal(decisionStatusForReviewConclusion("暂停执行"), "暂停");
  assert.equal(decisionStatusForReviewConclusion("废止"), "废止");
});

test("decision review UI is one panel, has prior evidence, and does not default optimistic answers", () => {
  const modal = source("../src/actions/modals.ts");
  const main = source("../src/main.ts");
  const styles = source("../styles.css");

  assert.match(modal, /title: "决议审议"/);
  assert.match(modal, /sws-review-wizard-context/);
  assert.match(modal, /sws-review-wizard-grid/);
  assert.match(modal, /sws-review-wizard-recommendation/);
  assert.match(modal, /sws-review-wizard-followup/);
  assert.match(modal, /\.sws-modal-actions button\.mod-cta/);
  assert.match(modal, /decisionReviewValidationMessage\(this\.values\)/);
  assert.match(modal, /execution: ""/);
  assert.match(modal, /effect: ""/);
  assert.match(modal, /conclusion: ""/);
  assert.doesNotMatch(modal, /private step = 0/);
  assert.doesNotMatch(modal, /生成审议/);

  assert.match(main, /decisionStatusForReviewConclusion/);
  assert.match(main, /frontmatter\["状态"\] = nextStatus/);
  assert.match(main, /value\.conclusion === "修订决议"/);
  assert.match(main, /# 审议结果/);
  assert.doesNotMatch(main, /请续写问题与整改/);

  assert.match(styles, /\.sws-review-wizard-group/);
  assert.match(styles, /button\.sws-review-wizard-choice\.is-active/);
  assert.match(styles, /\.sws-review-wizard-followup/);
  assert.match(styles, /\.sws-review-wizard-field > textarea \{[\s\S]*?min-height: 100px;/);
  assert.match(styles, /\.sws-review-wizard-followup \{[\s\S]*?align-content: start;/);
});
