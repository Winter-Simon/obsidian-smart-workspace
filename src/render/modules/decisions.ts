import { handleAsyncAction } from "../../ui/async-action";
import SmartHomepagePlugin from "../../main";
import { DecisionItem } from "../../data/decisions";
import { formatDate } from "../../utils/date";
import { createCard } from "../shared";
import { getWorkspaceDisplayName } from "../../utils/display";
import { reviewStructureClasses } from "../../data/review-style";
import { createButton, createIconButton, createStatusBadge, createToolbar } from "../../ui/primitives";

export function renderDueDecisions(plugin: SmartHomepagePlugin, parent: HTMLElement, decisions: DecisionItem[]): void {
  const { body } = createCard(parent, "审议部 · 提请审核", `${decisions.length} 项`);
  if (decisions.length === 0) {
    body.createDiv("smart-homepage-empty").setText("暂无待审议决议。");
    return;
  }
  const groups = [
    { title: "逾期与异常", items: decisions.filter((item) => item.abnormal || (item.daysSinceReview !== null && item.daysSinceReview > item.intervalDays)) },
    { title: "今日提请", items: decisions.filter((item) => !item.abnormal && (!item.latestReview || item.daysSinceReview === item.intervalDays)) },
    { title: "近期", items: decisions.filter((item) => !item.abnormal && item.latestReview && item.daysSinceReview !== item.intervalDays && (item.daysSinceReview ?? 0) <= item.intervalDays) }
  ].filter((group) => group.items.length > 0);
  groups.forEach((group, index) => {
    const section = body.createEl("details", { cls: "smart-homepage-decision-group" });
    const expansionKey = `decision-group:${group.title}`;
    section.open = plugin.isTodoExpanded(expansionKey, index === 0 || groups.length === 1);
    section.addEventListener("toggle", () => plugin.setTodoExpanded(expansionKey, section.open));
    const summary = section.createEl("summary");
    summary.createSpan({ text: group.title });
    createStatusBadge(summary, { text: String(group.items.length), className: "smart-homepage-pill" });
    const list = section.createDiv("smart-homepage-decision-list");
    group.items.slice(0, 8).forEach((decision) => renderDecision(plugin, list, decision));
  });
}

export function renderDecisionRows(plugin: SmartHomepagePlugin, parent: HTMLElement, decisions: DecisionItem[]): void {
  if (decisions.length === 0) {
    parent.createDiv("smart-homepage-empty").setText("暂无待审议决议。");
    return;
  }
  const list = parent.createDiv(reviewStructureClasses().list);
  decisions.slice(0, 8).forEach((decision) => renderDecision(plugin, list, decision));
}

function renderDecision(plugin: SmartHomepagePlugin, parent: HTMLElement, decision: DecisionItem): void {
  const structure = reviewStructureClasses();
  const row = parent.createDiv(`${structure.row} sws-review-decision-row`);
  const main = row.createDiv(`${structure.main} sws-review-decision-main`);
  const head = main.createDiv("sws-review-decision-head");
  createButton(head, { text: getWorkspaceDisplayName(decision.name), className: "smart-homepage-file-link sws-review-decision-title", onClick: handleAsyncAction(() => plugin.openDossier("决议", decision.file)) });
  createStatusBadge(head, { text: decision.reason, tone: decision.abnormal ? "danger" : "neutral", className: `sws-review-decision-status${decision.abnormal ? " is-abnormal" : ""}` });
  main.createDiv({ text: `${decision.nature} · ${decision.supervision} · ${decision.conclusion}`, cls: "sws-review-decision-meta" });
  renderLatestReview(plugin, main, decision);
  const tools = createToolbar(row, { label: `${getWorkspaceDisplayName(decision.name)} 决议操作`, className: "sws-review-decision-actions" });
  createIconButton(tools, { icon: "arrow-up-right", label: "查看决议详情", className: "sws-review-decision-open", onClick: handleAsyncAction(() => plugin.openDossier("决议", decision.file)) });
  createButton(tools, { text: "审议", className: "sws-review-decision-review", onClick: () => plugin.createReview(decision) });
}

function renderLatestReview(plugin: SmartHomepagePlugin, parent: HTMLElement, decision: DecisionItem): void {
  const row = parent.createDiv("sws-review-decision-review-meta");
  row.createSpan({ text: "上次审议", cls: "sws-review-decision-review-label" });
  if (!decision.latestReview) {
    row.createSpan({ text: "从未审议", cls: "sws-review-decision-review-value is-abnormal" });
    return;
  }
  const review = decision.latestReview;
  createButton(row, { text: review.date ? formatDate(review.date) : getWorkspaceDisplayName(review.file.basename), className: "smart-homepage-file-link sws-review-decision-review-link", onClick: handleAsyncAction(() => plugin.openDossier("审议", review.file)) });
  row.createSpan({ text: `${decision.daysSinceReview ?? "?"} 天前 · ${decision.conclusion || "待定"}`, cls: `sws-review-decision-review-value${decision.abnormal ? " is-abnormal" : ""}` });
}
