export interface DecisionReviewAssessment {
  execution: string;
  effect: string;
  conclusion: string;
}

const FOLLOW_UP_EXECUTION = new Set(["部分落实", "未落实", "未执行"]);
const FOLLOW_UP_EFFECT = new Set(["不佳"]);

export function decisionReviewNeedsFollowUp(value: DecisionReviewAssessment): boolean {
  return FOLLOW_UP_EXECUTION.has(value.execution)
    || FOLLOW_UP_EFFECT.has(value.effect)
    || Boolean(value.conclusion && value.conclusion !== "继续执行");
}

export interface DecisionReviewFormAssessment extends DecisionReviewAssessment {
  problem: string;
  followUp: string;
}

/** One source of truth for both submit eligibility and the inline missing-field hint. */
export function decisionReviewValidationMessage(value: DecisionReviewFormAssessment): string {
  const missingChoices: string[] = [];
  if (!value.execution) missingChoices.push("执行情况");
  if (!value.effect) missingChoices.push("效果评价");
  if (!value.conclusion) missingChoices.push("审查结论");

  const missingFollowUp: string[] = [];
  if (decisionReviewNeedsFollowUp(value)) {
    if (!value.problem.trim()) missingFollowUp.push("问题");
    if (!value.followUp.trim()) missingFollowUp.push("后续处理");
  }

  if (!missingChoices.length && !missingFollowUp.length) return "判断完整，可以确认审议。";
  const parts: string[] = [];
  if (missingChoices.length) parts.push("选择" + missingChoices.join("、"));
  if (missingFollowUp.length) parts.push("补充" + missingFollowUp.join("和"));
  return "还需" + parts.join("；") + "。";
}

export function recommendDecisionReviewConclusion(execution: string, effect: string): string {
  if (!execution || !effect) return "";
  if ((execution === "未落实" || execution === "未执行") && effect === "不佳") return "暂停执行";
  if (FOLLOW_UP_EXECUTION.has(execution) || FOLLOW_UP_EFFECT.has(effect)) return "调整执行";
  return "继续执行";
}

export function decisionStatusForReviewConclusion(conclusion: string): "暂停" | "废止" | null {
  if (conclusion === "暂停执行") return "暂停";
  if (conclusion === "废止") return "废止";
  return null;
}
