import { handleAsyncAction } from "../ui/async-action";
import SmartHomepagePlugin from "../main";
import type { DecisionItem } from "../data/decisions";
import type { ProjectWorkspaceData } from "../data/workspace";
import type { OpinionItem } from "../data/opinions";
import type { ProposalItem } from "../data/proposals";
import { renderDecisionRows } from "./modules/decisions";
import { reviewStructureClasses } from "../data/review-style";
import { createButton, createIconButton, createStatusBadge, createToolbar, createWorkspaceHeader, createWorkspaceTabs } from "../ui/primitives";
import { formatDate } from "../utils/date";

export type ReviewSubview = "due" | "proposals" | "decisions";

export function renderReviewWorkspace(
  plugin: SmartHomepagePlugin,
  parent: HTMLElement,
  data: ProjectWorkspaceData,
  decisions: DecisionItem[],
  opinions: OpinionItem[] = [],
  proposals: ProposalItem[] = []
): void {
  const workspace = parent.createDiv("sws-review-workspace");
  const heading = createWorkspaceHeader(workspace, {
    title: "审议",
    description: "处理待审事项，追踪议案与生效决议。",
    className: "sws-review-heading",
    actionsLabel: "审议工作区操作"
  });
  const titleLine = heading.copy.createDiv("sws-editorial-title-line");
  heading.copy.insertBefore(titleLine, heading.title);
  titleLine.appendChild(heading.title);

  const tabs = createWorkspaceTabs(workspace, {
    label: "审议视图",
    className: "sws-review-tabs sws-editorial-tabs",
    active: plugin.reviewTab,
    items: [
      { id: "due", label: "待审" },
      { id: "proposals", label: "议案" },
      { id: "decisions", label: "决议" }
    ] satisfies Array<{ id: ReviewSubview; label: string }>,
    onChange: (id) => plugin.setReviewTab(id)
  });
  titleLine.appendChild(tabs);

  const body = workspace.createDiv("sws-review-body");
  if (plugin.reviewTab === "proposals") renderProposals(plugin, body, proposals);
  else if (plugin.reviewTab === "decisions") renderDecisionRows(plugin, body, decisions);
  else renderDue(plugin, body, data, decisions, opinions, proposals);
  plugin.renderInstrumentation.increment("decisions");
}

function renderDue(
  plugin: SmartHomepagePlugin,
  parent: HTMLElement,
  data: ProjectWorkspaceData,
  decisions: DecisionItem[],
  opinions: OpinionItem[],
  proposals: ProposalItem[]
): void {
  void data;
  const pendingProposals = proposals.filter((item) => item.status === "待议" || item.status === "修订中");
  const dueDecisions = decisions.filter((decision) => decision.due || decision.abnormal);
  const dueOpinions = opinions.filter((opinion) => opinion.due);

  const dueItems: ReviewDueItem[] = [
    ...dueDecisions.map((decision) => ({
      key: `decision:${decision.runtimeKey}`,
      kind: "decision" as const,
      title: reviewDecisionTitle(decision.name),
      meta: decisionQueueMeta(decision),
      decision
    })),
    ...pendingProposals.map((proposal) => ({
      key: `proposal:${proposal.stableId}`,
      kind: "proposal" as const,
      title: proposal.title,
      meta: `${proposal.status} · ${proposal.createdDate}`,
      proposal
    })),
  ];

  const filtered = dueItems.filter((item) => {
    if (plugin.reviewDueFilter === "all") return true;
    if (plugin.reviewDueFilter === "proposals") return item.kind === "proposal";
    return item.kind === "decision";
  });
  const selected = filtered.find((item) => item.key === plugin.reviewDueSelectionKey) ?? filtered[0] ?? null;
  const total = pendingProposals.length + dueDecisions.length;

  renderDueFilterBar(plugin, parent, {
    all: total,
    proposals: pendingProposals.length,
    decisions: dueDecisions.length
  });

  const board = parent.createDiv("sws-review-unified-board");
  const currentPane = board.createDiv("sws-review-current-pane");
  const selectedPosition = selected ? filtered.findIndex((item) => item.key === selected.key) + 1 : 0;
  renderCurrentDueItem(plugin, currentPane, selected, selectedPosition, filtered.length);

  const queuePane = board.createDiv("sws-review-unified-queue");
  const queueHeading = queuePane.createDiv("sws-review-unified-queue-head");
  queueHeading.createSpan({ text: "待审队列" });
  queueHeading.createSpan({
    text: `${filtered.length} 项`,
    cls: "smart-homepage-muted sws-review-unified-queue-count"
  });
  const queueList = queuePane.createDiv("sws-review-unified-queue-list");
  if (!filtered.length) {
    queueList.createDiv({ text: "当前筛选下没有待审事项。", cls: "smart-homepage-empty" });
  } else {
    filtered.forEach((item) => renderUnifiedQueueItem(plugin, queueList, item, item.key === selected?.key));
  }

  if (dueOpinions.length) {
    const legacy = queuePane.createEl("details", { cls: "sws-review-legacy" });
    legacy.createEl("summary", { text: `历史意见 · ${dueOpinions.length}` });
    const legacyBody = legacy.createDiv("sws-review-legacy-body");
    dueOpinions.forEach((opinion) => renderOpinionRow(plugin, legacyBody, opinion));
  }
}

type ReviewDueItem =
  | { key: string; kind: "proposal"; title: string; meta: string; proposal: ProposalItem }
  | { key: string; kind: "decision"; title: string; meta: string; decision: DecisionItem };

function renderDueFilterBar(
  plugin: SmartHomepagePlugin,
  parent: HTMLElement,
  counts: { all: number; proposals: number; decisions: number }
): void {
  const bar = parent.createDiv("sws-review-due-filterbar");
  const filters: Array<{ id: "all" | "proposals" | "decisions"; label: string; count: number }> = [
    { id: "all", label: "全部", count: counts.all },
    { id: "proposals", label: "议案", count: counts.proposals },
    { id: "decisions", label: "决议", count: counts.decisions }
  ];
  filters.forEach(({ id, label, count }) => {
    const button = createButton(bar, {
      text: `${label} ${count}`,
      className: `sws-review-due-filter${plugin.reviewDueFilter === id ? " is-active" : ""}`,
      onClick: () => void plugin.setReviewDueFilter(id)
    });
    button.setAttribute("aria-pressed", plugin.reviewDueFilter === id ? "true" : "false");
  });
}

function renderCurrentDueItem(plugin: SmartHomepagePlugin, parent: HTMLElement, item: ReviewDueItem | null, position: number, visibleCount: number): void {
  const heading = parent.createDiv("sws-review-current-heading");
  heading.createSpan({ text: "当前事项", cls: "sws-review-current-heading-title" });
  heading.createSpan({
    text: item ? `${position} / ${visibleCount}` : "已清空",
    cls: "smart-homepage-muted sws-review-current-heading-meta"
  });
  const stage = parent.createDiv("sws-review-unified-current");
  if (!item) {
    stage.createDiv({ text: "当前没有需要处理的事项。", cls: "smart-homepage-empty" });
    return;
  }
  if (item.kind === "proposal") renderCurrentProposal(plugin, stage, item.proposal);
  else renderCurrentDecision(plugin, stage, item.decision);
}

function renderCurrentProposal(plugin: SmartHomepagePlugin, parent: HTMLElement, proposal: ProposalItem): void {
  const shell = parent.createDiv("sws-review-current-item is-proposal");
  renderCurrentEyebrow(shell, "议案", proposal.status);
  createButton(shell, {
    text: proposal.title,
    className: "smart-homepage-file-link sws-review-current-title",
    onClick: () => plugin.openFile(proposal.file)
  });
  shell.createDiv({ text: readableProposalBody(proposal.body), cls: "sws-review-current-body is-document" });
  shell.createDiv({
    text: `${proposal.createdDate} · ${proposal.sourceMaterials.length ? `来源素材 ${proposal.sourceMaterials.length}` : "无来源素材"}`,
    cls: "sws-review-current-meta"
  });
  const tools = createToolbar(shell, { label: `${proposal.title} 议案操作`, className: "sws-review-current-actions" });
  createButton(tools, { text: "打开议案", className: "sws-review-current-secondary", onClick: handleAsyncAction(() => plugin.openFile(proposal.file)) });
}

function renderCurrentDecision(plugin: SmartHomepagePlugin, parent: HTMLElement, decision: DecisionItem): void {
  const shell = parent.createDiv("sws-review-current-item is-decision");
  renderCurrentEyebrow(shell, "决议复核", decision.reason, decision.abnormal);
  createButton(shell, {
    text: reviewDecisionTitle(decision.name),
    className: "smart-homepage-file-link sws-review-current-title",
    onClick: () => plugin.openDossier("决议", decision.file)
  });
  shell.createDiv({
    text: `${decision.nature} · ${decision.supervision} · 形成于 ${decision.date || "日期未定"}`,
    cls: "sws-review-current-meta"
  });

  const review = shell.createDiv("sws-review-current-review");
  review.createDiv({ text: "上次审议", cls: "sws-review-current-review-label" });
  if (!decision.latestReview) {
    review.createDiv({ text: "从未审议", cls: "sws-review-current-review-value is-abnormal" });
  } else {
    const latest = decision.latestReview;
    const date = latest.date ? formatDate(latest.date) : "日期不明";
    review.createDiv({
      text: [date, latest.execution, latest.effect, latest.conclusion].filter(Boolean).join(" · "),
      cls: `sws-review-current-review-value${decision.abnormal ? " is-abnormal" : ""}`
    });
  }

  const tools = createToolbar(shell, { label: `${reviewDecisionTitle(decision.name)} 决议复核`, className: "sws-review-current-actions" });
  createButton(tools, { text: "开始审议", className: "sws-review-current-primary", onClick: () => plugin.createReview(decision) });
  createButton(tools, { text: "查看决议", className: "sws-review-current-secondary", onClick: handleAsyncAction(() => plugin.openDossier("决议", decision.file)) });
}

function renderCurrentEyebrow(parent: HTMLElement, kind: string, state: string, danger = false): void {
  const eyebrow = parent.createDiv("sws-review-current-eyebrow");
  eyebrow.createSpan({ text: kind, cls: "sws-review-current-kind" });
  createStatusBadge(eyebrow, { text: state, tone: danger ? "danger" : "neutral", className: "sws-review-current-state" });
}

function renderUnifiedQueueItem(plugin: SmartHomepagePlugin, parent: HTMLElement, item: ReviewDueItem, active: boolean): void {
  const row = parent.createEl("button", { cls: `sws-review-unified-queue-item${active ? " is-active" : ""}` });
  row.type = "button";
  row.setAttribute("aria-pressed", active ? "true" : "false");
  row.addEventListener("click", () => void plugin.setReviewDueSelection(item.key));
  row.createSpan({ text: item.title, cls: "sws-review-unified-queue-title" });
  const meta = plugin.reviewDueFilter === "all" ? `${reviewDueKindLabel(item.kind)} · ${item.meta}` : item.meta;
  row.createSpan({ text: meta, cls: "sws-review-unified-queue-meta" });
}

function reviewDueKindLabel(kind: ReviewDueItem["kind"]): string {
  if (kind === "proposal") return "议案";
  return "决议";
}

function decisionQueueMeta(decision: DecisionItem): string {
  const age = decision.daysSinceReview === null ? "" : ` · ${decision.daysSinceReview} 天前`;
  return `${decision.reason}${age}`;
}

function readableProposalBody(value: string): string {
  const text = value
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^[-*+]\s+/gm, "")
    .replace(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text || "（暂无议案正文）";
}

function reviewDecisionTitle(value: string): string {
  return value.replace(/^测试案例[·・:\s-]*/u, "").trim() || value;
}
function renderProposals(plugin: SmartHomepagePlugin, parent: HTMLElement, proposals: ProposalItem[]): void {
  const header = parent.createDiv("sws-review-section-header");
  header.createEl("h3", { text: "议案" });
  header.createSpan({ text: `${proposals.length} 项`, cls: "smart-homepage-muted" });
  if (!proposals.length) {
    parent.createDiv("smart-homepage-empty").setText("暂无议案。");
    return;
  }
  const list = parent.createDiv(reviewStructureClasses().list);
  proposals.forEach((proposal) => renderProposalRow(plugin, list, proposal));
}

function renderProposalRow(plugin: SmartHomepagePlugin, parent: HTMLElement, proposal: ProposalItem): void {
  const row = parent.createDiv("sws-review-row sws-proposal-row");
  const main = row.createDiv("sws-review-row-main");
  createButton(main, { text: proposal.title, className: "smart-homepage-file-link sws-proposal-title", onClick: handleAsyncAction(() => plugin.openFile(proposal.file)) });
  main.createSpan({ text: `${proposal.createdDate} · ${proposal.sourceMaterials.length ? `来源素材 ${proposal.sourceMaterials.length}` : "无来源素材"}`, cls: "smart-homepage-muted sws-proposal-meta" });
  const tools = createToolbar(row, { label: `${proposal.title} 议案操作`, className: "sws-proposal-actions" });
  createStatusBadge(tools, { text: proposal.status, tone: proposal.status === "待议" ? "accent" : "neutral", className: "sws-proposal-status" });
  createIconButton(tools, { icon: "arrow-up-right", label: `打开议案：${proposal.title}`, className: "sws-proposal-open", onClick: handleAsyncAction(() => plugin.openFile(proposal.file)) });
}

function renderOpinionRow(plugin: SmartHomepagePlugin, parent: HTMLElement, opinion: OpinionItem): void {
  const row = parent.createDiv("sws-review-row sws-opinion-row is-legacy");
  const main = row.createDiv("sws-review-row-main");
  createButton(main, { text: opinion.title, className: "smart-homepage-file-link sws-opinion-title", onClick: handleAsyncAction(() => plugin.openFile(opinion.file)) });
  const next = opinion.nextReviewDate ? `下次 ${opinion.nextReviewDate}` : "尚未排期";
  main.createSpan({ text: `${opinion.status} · 每 ${opinion.cycleDays} 天 · ${opinion.due ? `${next} · 到期` : next}`, cls: `sws-opinion-meta${opinion.due ? " is-due" : ""}` });
  if (opinion.status === "审议中") {
    createIconButton(row, { icon: "history", label: `审议历史意见：${opinion.title}`, className: "sws-opinion-review", onClick: () => plugin.openOpinionReview(opinion) });
  }
}

function renderDueSection(parent: HTMLElement, title: string, count: number, render: (section: HTMLElement) => void): void {
  const section = parent.createDiv("sws-review-section");
  const heading = section.createDiv("sws-review-section-header");
  heading.createEl("h3", { text: title });
  heading.createSpan({ text: `${count} 项`, cls: "smart-homepage-muted" });
  render(section);
}
