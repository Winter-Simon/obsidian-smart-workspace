import { Menu } from "obsidian";
import SmartHomepagePlugin from "../main";
import type { DecisionItem } from "../data/decisions";
import type { ProjectWorkspaceData } from "../data/workspace";
import type { OpinionItem } from "../data/opinions";
import { THOUGHT_MATERIAL_CATEGORIES, type ThoughtMaterialCategory, type ThoughtMaterialItem } from "../data/thought-materials";
import type { ProposalItem } from "../data/proposals";
import { renderDecisionRows } from "./modules/decisions";
import { reviewStructureClasses } from "../data/review-style";
import { createButton, createIconButton, createStatusBadge, createToolbar, createWorkspaceHeader, createWorkspaceTabs } from "../ui/primitives";
import { formatDate } from "../utils/date";

export type ReviewSubview = "due" | "materials" | "proposals" | "decisions";

export function renderReviewWorkspace(
  plugin: SmartHomepagePlugin,
  parent: HTMLElement,
  data: ProjectWorkspaceData,
  decisions: DecisionItem[],
  opinions: OpinionItem[] = [],
  materials: ThoughtMaterialItem[] = [],
  proposals: ProposalItem[] = []
): void {
  const workspace = parent.createDiv("sws-review-workspace");
  const heading = createWorkspaceHeader(workspace, {
    title: "审议",
    description: "处理待审事项，整理思论素材，并追踪议案与生效决议。",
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
      { id: "materials", label: "素材" },
      { id: "proposals", label: "议案" },
      { id: "decisions", label: "决议" }
    ] satisfies Array<{ id: ReviewSubview; label: string }>,
    onChange: (id) => plugin.setReviewTab(id)
  });
  titleLine.appendChild(tabs);

  const body = workspace.createDiv("sws-review-body");
  if (plugin.reviewTab === "materials") renderMaterials(plugin, body, materials);
  else if (plugin.reviewTab === "proposals") renderProposals(plugin, body, proposals);
  else if (plugin.reviewTab === "decisions") renderDecisionRows(plugin, body, decisions);
  else renderDue(plugin, body, data, decisions, opinions, materials, proposals);
  plugin.renderInstrumentation.increment("decisions");
}

function renderDue(
  plugin: SmartHomepagePlugin,
  parent: HTMLElement,
  data: ProjectWorkspaceData,
  decisions: DecisionItem[],
  opinions: OpinionItem[],
  materials: ThoughtMaterialItem[],
  proposals: ProposalItem[]
): void {
  void data;
  const pendingMaterials = materials.filter((item) => item.status === "待甄别");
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
    ...pendingMaterials.map((material) => ({
      key: `material:${material.sourceKey}`,
      kind: "material" as const,
      title: reviewMaterialTitle(material.title),
      meta: `${material.date}${material.category ? ` · ${material.category}` : ""}`,
      material
    }))
  ];

  const filtered = dueItems.filter((item) => {
    if (plugin.reviewDueFilter === "all") return true;
    if (plugin.reviewDueFilter === "materials") return item.kind === "material";
    if (plugin.reviewDueFilter === "proposals") return item.kind === "proposal";
    return item.kind === "decision";
  });
  const selected = filtered.find((item) => item.key === plugin.reviewDueSelectionKey) ?? filtered[0] ?? null;
  const total = pendingMaterials.length + pendingProposals.length + dueDecisions.length;

  renderDueFilterBar(plugin, parent, {
    all: total,
    materials: pendingMaterials.length,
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
  | { key: string; kind: "material"; title: string; meta: string; material: ThoughtMaterialItem }
  | { key: string; kind: "proposal"; title: string; meta: string; proposal: ProposalItem }
  | { key: string; kind: "decision"; title: string; meta: string; decision: DecisionItem };

function renderDueFilterBar(
  plugin: SmartHomepagePlugin,
  parent: HTMLElement,
  counts: { all: number; materials: number; proposals: number; decisions: number }
): void {
  const bar = parent.createDiv("sws-review-due-filterbar");
  const filters: Array<{ id: "all" | "materials" | "proposals" | "decisions"; label: string; count: number }> = [
    { id: "all", label: "全部", count: counts.all },
    { id: "materials", label: "思论", count: counts.materials },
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
  if (item.kind === "material") renderCurrentMaterial(plugin, stage, item.material);
  else if (item.kind === "proposal") renderCurrentProposal(plugin, stage, item.proposal);
  else renderCurrentDecision(plugin, stage, item.decision);
}

function renderCurrentMaterial(plugin: SmartHomepagePlugin, parent: HTMLElement, material: ThoughtMaterialItem): void {
  const shell = parent.createDiv("sws-review-current-item is-material");
  shell.tabIndex = 0;
  shell.setAttribute("aria-label", `待甄别思论：${reviewMaterialTitle(material.title)}。按 1 立案，2 留存，3 舍弃。`);
  shell.addEventListener("keydown", (event) => {
    if (event.target !== shell || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "1") { event.preventDefault(); void plugin.promoteThoughtMaterial(material); }
    else if (event.key === "2") { event.preventDefault(); void plugin.retainThoughtMaterial(material); }
    else if (event.key === "3") { event.preventDefault(); void plugin.discardThoughtMaterial(material); }
  });
  renderCurrentEyebrow(shell, "思论", "待甄别");
  createButton(shell, {
    text: reviewMaterialTitle(material.title),
    className: "smart-homepage-file-link sws-review-current-title",
    onClick: () => plugin.openFile(material.file)
  });
  shell.createDiv({
    text: material.body.trim() || material.preview.join(" · ") || "（无正文）",
    cls: "sws-review-current-body"
  });
  shell.createDiv({
    text: `${material.date} · 来源日记${material.category ? ` · ${material.category}` : ""}`,
    cls: "sws-review-current-meta"
  });
  const tools = createToolbar(shell, { label: `${reviewMaterialTitle(material.title)} 素材判断`, className: "sws-review-current-actions" });
  const proposal = createButton(tools, { text: "立案", className: "sws-review-triage-action sws-review-triage-primary", onClick: () => void plugin.promoteThoughtMaterial(material) });
  proposal.dataset.shortcut = "1";
  const retain = createButton(tools, { text: "留存", className: "sws-review-triage-action", onClick: () => void plugin.retainThoughtMaterial(material) });
  retain.dataset.shortcut = "2";
  const discard = createButton(tools, { text: "舍弃", className: "sws-review-triage-action sws-review-triage-discard", onClick: () => void plugin.discardThoughtMaterial(material) });
  discard.dataset.shortcut = "3";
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
  createButton(tools, { text: "打开议案", className: "sws-review-current-secondary", onClick: () => plugin.openFile(proposal.file) });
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
  createButton(tools, { text: "查看决议", className: "sws-review-current-secondary", onClick: () => plugin.openDossier("决议", decision.file) });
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
  if (kind === "material") return "思论";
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
function renderMaterials(plugin: SmartHomepagePlugin, parent: HTMLElement, materials: ThoughtMaterialItem[]): void {
  const pending = materials.filter((item) => item.status === "待甄别");
  const retained = materials.filter((item) => item.status === "留存");
  const summary = parent.createDiv("sws-review-material-summary");
  if (pending.length) summary.createSpan({ text: `待甄别 ${pending.length}` });
  summary.createSpan({ text: `留存素材 ${retained.length}` });

  if (!pending.length && !retained.length) {
    parent.createDiv("smart-homepage-empty").setText("暂无素材；新的日记思论会先进入“待审”。");
    return;
  }

  const board = parent.createDiv(`sws-review-material-board${pending.length ? " has-pending" : " is-retained-only"}`);
  if (pending.length) {
    const pendingColumn = board.createDiv("sws-review-material-column is-pending");
    renderDueSection(pendingColumn, "待甄别", pending.length, (section) => {
      section.createDiv({ text: "这里保留待审库存；正式甄别仍建议在“待审”工作台连续完成。", cls: "smart-homepage-muted sws-review-triage-hint" });
      const list = section.createDiv("sws-review-material-list");
      pending.forEach((item) => renderMaterialRow(plugin, list, item, true));
    });
  }

  const retainedColumn = board.createDiv("sws-review-material-column is-retained");
  if (!retained.length) {
    retainedColumn.createDiv("smart-homepage-empty").setText("暂无留存素材；在“待审”中选择“留存”后会出现在这里。");
    return;
  }
  renderDueSection(retainedColumn, "留存素材", retained.length, (section) => {
    section.createDiv({ text: "保留有价值但暂不需要形成议案的情绪、观察、语录、灵感与方法。", cls: "smart-homepage-muted sws-review-triage-hint" });
    const controls = section.createDiv("sws-review-material-filter");
    const searchWrap = controls.createDiv("sws-review-material-search");
    const search = searchWrap.createEl("input", { cls: "sws-review-material-search-input" });
    search.type = "search";
    search.placeholder = "搜索留存素材…";
    search.setAttribute("aria-label", "搜索留存素材");
    search.value = plugin.reviewMaterialSearch;
    const filterRow = controls.createDiv("sws-review-material-filter-chips");
    const filters: Array<{ id: "all" | "uncategorized" | ThoughtMaterialCategory; label: string }> = [
      { id: "all", label: "全部" },
      ...THOUGHT_MATERIAL_CATEGORIES.map((category) => ({ id: category, label: category })),
      { id: "uncategorized", label: "未分类" }
    ];
    const resultMeta = controls.createDiv("smart-homepage-muted sws-review-material-filter-result");
    const list = section.createDiv("sws-review-material-list");
    const rows = retained.map((item) => ({ item, row: renderMaterialRow(plugin, list, item, false) }));
    const empty = section.createDiv({ text: "没有符合当前筛选的留存素材。", cls: "smart-homepage-empty sws-review-material-filter-empty" });
    empty.hidden = true;

    const applyFilter = () => {
      const query = plugin.reviewMaterialSearch.trim().toLocaleLowerCase();
      const category = plugin.reviewMaterialCategoryFilter;
      let visible = 0;
      rows.forEach(({ item, row }) => {
        const categoryMatch = category === "all"
          || (category === "uncategorized" ? !item.category : item.category === category);
        const haystack = `${item.title}\n${item.preview.join(" ")}\n${item.body}\n${item.date}\n${item.category ?? ""}`.toLocaleLowerCase();
        const match = categoryMatch && (!query || haystack.includes(query));
        row.hidden = !match;
        if (match) visible += 1;
      });
      resultMeta.setText(`显示 ${visible} / ${retained.length}`);
      empty.hidden = visible > 0;
      filterRow.querySelectorAll<HTMLButtonElement>("button").forEach((button) => {
        const active = button.dataset.filterId === category;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", active ? "true" : "false");
      });
    };

    filters.forEach(({ id, label }) => {
      const button = createButton(filterRow, { text: label, className: "sws-review-material-filter-chip", onClick: () => {
        plugin.reviewMaterialCategoryFilter = id;
        applyFilter();
      } });
      button.dataset.filterId = id;
    });
    search.addEventListener("input", () => {
      plugin.reviewMaterialSearch = search.value;
      applyFilter();
    });
    applyFilter();
  });
}

function renderMaterialQueueItem(plugin: SmartHomepagePlugin, parent: HTMLElement, material: ThoughtMaterialItem): void {
  const displayTitle = reviewMaterialTitle(material.title);
  const row = parent.createDiv("sws-review-queue-item");
  row.tabIndex = 0;
  row.setAttribute("role", "button");
  row.setAttribute("aria-label", `切换为当前甄别：${displayTitle}`);
  const copy = row.createDiv("sws-review-queue-item-copy");
  copy.createDiv({ text: displayTitle, cls: "sws-review-queue-item-title" });
  copy.createDiv({ text: material.preview.join(" · ") || material.body.slice(0, 88) || "（无正文）", cls: "sws-review-queue-item-preview" });
  copy.createDiv({ text: material.date, cls: "sws-review-queue-item-meta" });
  const more = createIconButton(row, { icon: "ellipsis", label: `${displayTitle} 更多操作`, className: "sws-review-queue-more" });
  more.addEventListener("click", (event) => {
    event.stopPropagation();
    const menu = new Menu();
    menu.addItem((entry) => entry.setTitle("打开来源日记").setIcon("file-text").onClick(() => void plugin.openFile(material.file)));
    menu.showAtMouseEvent(event);
  });
  const select = () => void plugin.selectReviewThoughtMaterial(material);
  row.addEventListener("click", select);
  row.addEventListener("keydown", (event) => {
    if (event.target !== row || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    select();
  });
}

function renderMaterialRow(plugin: SmartHomepagePlugin, parent: HTMLElement, material: ThoughtMaterialItem, compact: boolean, current = false): HTMLElement {
  const pending = material.status === "待甄别";
  const displayTitle = reviewMaterialTitle(material.title);
  const row = parent.createDiv(`sws-review-material-row${compact ? " is-compact" : ""}${current ? " is-triage-current" : ""}`);
  row.dataset.swsMaterialPending = pending ? "true" : "false";
  if (pending) {
    row.tabIndex = 0;
    row.setAttribute("aria-label", `待甄别素材：${displayTitle}。按 1 立案，2 留存，3 舍弃。`);
    row.addEventListener("keydown", (event) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      const action = event.key === "1" ? "proposal" : event.key === "2" ? "retain" : event.key === "3" ? "discard" : "";
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      void triageMaterial(plugin, row, material, action);
    });
  }
  const main = row.createDiv("sws-review-material-main");
  const head = main.createDiv("sws-review-material-head");
  createButton(head, { text: displayTitle, className: "smart-homepage-file-link sws-review-material-title", onClick: () => plugin.openFile(material.file) });
  if (pending && material.category) {
    createStatusBadge(head, { text: material.category, tone: "neutral", className: "sws-review-material-status" });
  } else if (!pending) {
    const statusText = material.category ? `留存 · ${material.category}` : "留存";
    createStatusBadge(head, { text: statusText, tone: "neutral", className: "sws-review-material-status" });
  }
  main.createDiv({ text: material.preview.join(" · ") || material.body.slice(0, 120) || "（无正文）", cls: "sws-review-material-preview" });
  main.createDiv({ text: `${material.date} · 思论`, cls: "smart-homepage-muted sws-review-material-meta" });

  const tools = createToolbar(row, { label: `${displayTitle} 素材操作`, className: "sws-review-material-actions" });
  if (pending) {
    const proposal = createButton(tools, { text: "立案", className: "sws-review-triage-action sws-review-triage-primary", onClick: () => void triageMaterial(plugin, row, material, "proposal") });
    proposal.dataset.shortcut = "1";
    const retain = createButton(tools, { text: "留存", className: "sws-review-triage-action", onClick: () => void triageMaterial(plugin, row, material, "retain") });
    retain.dataset.shortcut = "2";
    const discard = createButton(tools, { text: "舍弃", className: "sws-review-triage-action sws-review-triage-discard", onClick: () => void triageMaterial(plugin, row, material, "discard") });
    discard.dataset.shortcut = "3";
  } else if (material.status === "留存") {
    createButton(tools, { text: "转为议案", className: "smart-workspace-detail-link", onClick: () => void plugin.promoteThoughtMaterial(material) });
  }
  const more = createIconButton(tools, { icon: "ellipsis", label: `${displayTitle} 更多素材操作`, className: "sws-review-overflow" });
  more.addEventListener("click", (event) => {
    const menu = new Menu();
    if (material.status === "留存") {
      THOUGHT_MATERIAL_CATEGORIES.forEach((category) => addMaterialCategoryItem(menu, plugin, material, category));
      if (material.category) menu.addItem((entry) => entry.setTitle("取消分类").onClick(() => void plugin.updateThoughtMaterialCategory(material, "")));
      menu.addSeparator();
    }
    if (!pending) menu.addItem((entry) => entry.setTitle("重新甄别").onClick(() => void plugin.reopenThoughtMaterial(material)));
    menu.addItem((entry) => entry.setTitle("打开来源日记").setIcon("file-text").onClick(() => void plugin.openFile(material.file)));
    menu.showAtMouseEvent(event);
  });
  return row;
}

async function triageMaterial(plugin: SmartHomepagePlugin, row: HTMLElement, material: ThoughtMaterialItem, action: "proposal" | "retain" | "discard"): Promise<void> {
  const doc = row.ownerDocument;
  if (action === "proposal") await plugin.promoteThoughtMaterial(material);
  else if (action === "retain") await plugin.retainThoughtMaterial(material);
  else await plugin.discardThoughtMaterial(material);
  doc.defaultView?.requestAnimationFrame(() => {
    const next = Array.from(doc.querySelectorAll<HTMLElement>('.sws-review-workspace [data-sws-material-pending="true"]'))
      .find((candidate) => candidate.isConnected && candidate.offsetParent !== null);
    next?.focus();
  });
}

function addMaterialCategoryItem(menu: Menu, plugin: SmartHomepagePlugin, material: ThoughtMaterialItem, category: ThoughtMaterialCategory): void {
  menu.addItem((entry) => entry.setTitle(`归类：${category}`).setChecked(material.category === category).onClick(() => void plugin.updateThoughtMaterialCategory(material, category)));
}

function renderProposals(plugin: SmartHomepagePlugin, parent: HTMLElement, proposals: ProposalItem[]): void {
  const header = parent.createDiv("sws-review-section-header");
  header.createEl("h3", { text: "议案" });
  header.createSpan({ text: `${proposals.length} 项`, cls: "smart-homepage-muted" });
  if (!proposals.length) {
    parent.createDiv("smart-homepage-empty").setText("从思论素材“转为议案”后，会在这里形成正式待议主张。");
    return;
  }
  const list = parent.createDiv(reviewStructureClasses().list);
  proposals.forEach((proposal) => renderProposalRow(plugin, list, proposal));
}

function renderProposalRow(plugin: SmartHomepagePlugin, parent: HTMLElement, proposal: ProposalItem): void {
  const row = parent.createDiv("sws-review-row sws-proposal-row");
  const main = row.createDiv("sws-review-row-main");
  createButton(main, { text: proposal.title, className: "smart-homepage-file-link sws-proposal-title", onClick: () => plugin.openFile(proposal.file) });
  main.createSpan({ text: `${proposal.createdDate} · ${proposal.sourceMaterials.length ? `来源素材 ${proposal.sourceMaterials.length}` : "无来源素材"}`, cls: "smart-homepage-muted sws-proposal-meta" });
  const tools = createToolbar(row, { label: `${proposal.title} 议案操作`, className: "sws-proposal-actions" });
  createStatusBadge(tools, { text: proposal.status, tone: proposal.status === "待议" ? "accent" : "neutral", className: "sws-proposal-status" });
  createIconButton(tools, { icon: "arrow-up-right", label: `打开议案：${proposal.title}`, className: "sws-proposal-open", onClick: () => plugin.openFile(proposal.file) });
}

function renderOpinionRow(plugin: SmartHomepagePlugin, parent: HTMLElement, opinion: OpinionItem): void {
  const row = parent.createDiv("sws-review-row sws-opinion-row is-legacy");
  const main = row.createDiv("sws-review-row-main");
  createButton(main, { text: opinion.title, className: "smart-homepage-file-link sws-opinion-title", onClick: () => plugin.openFile(opinion.file) });
  const next = opinion.nextReviewDate ? `下次 ${opinion.nextReviewDate}` : "尚未排期";
  main.createSpan({ text: `${opinion.status} · 每 ${opinion.cycleDays} 天 · ${opinion.due ? `${next} · 到期` : next}`, cls: `sws-opinion-meta${opinion.due ? " is-due" : ""}` });
  if (opinion.status === "审议中") {
    createIconButton(row, { icon: "history", label: `审议历史意见：${opinion.title}`, className: "sws-opinion-review", onClick: () => plugin.openOpinionReview(opinion) });
  }
}

function addReviewOverviewMetric(parent: HTMLElement, label: string, value: number, active: boolean): void {
  const item = parent.createDiv(`sws-review-overview-metric${active ? " is-active" : ""}`);
  item.createSpan({ text: label, cls: "sws-review-overview-label" });
  item.createSpan({ text: String(value), cls: "sws-review-overview-value" });
}

function reviewMaterialTitle(value: string): string {
  const normalized = value.trim().replace(/^\s*(?:(?:第\s*)?(?:\d+(?:\.\d+)*|[一二三四五六七八九十百]+)(?:\s*[.．、:：)）-]\s*|\s+))+/, "").trim();
  return normalized || "未命名思论";
}

function renderDueSection(parent: HTMLElement, title: string, count: number, render: (section: HTMLElement) => void): void {
  const section = parent.createDiv("sws-review-section");
  const heading = section.createDiv("sws-review-section-header");
  heading.createEl("h3", { text: title });
  heading.createSpan({ text: `${count} 项`, cls: "smart-homepage-muted" });
  render(section);
}
