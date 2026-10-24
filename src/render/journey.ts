import { TFile, setIcon } from "obsidian";
import type SmartHomepagePlugin from "../main";
import type { AchievementWorkspace } from "../data/achievement-service";
import type { AchievementProgress } from "../feedback/achievements/types";
import type { JourneyEvent, JourneyEventType } from "../feedback/types";
import type { ProjectAchievementGroup } from "../feedback/achievements/grouping";
import { achievementImageResourcePath } from "../data/achievement-image";
import {
  achievementPersonalRecords,
  achievementStateIcon,
  nextAchievementProgress,
  recentAchievementProgress
} from "../feedback/achievements/presentation";
import { isHonorAchievement } from "../feedback/achievements/honor";
import {
  achievementBrowseVisualState,
  achievementWallEntries,
  journeyDisplayTitle,
  type AchievementBrowseCategory,
  type AchievementBrowseStatus,
  type AchievementStatusFilter
} from "../feedback/achievements/wall";
import { activateAchievementImagePreview, isAchievementImagePreviewKey } from "./achievement-image-trigger";
import { resolveProjectSource } from "../data/project-identity";
import { resolveAchievementSource } from "../data/achievement-source";
import { createButton, createToolbar } from "../ui/primitives";

const ACHIEVEMENT_STATUS_FILTERS: Array<[AchievementStatusFilter, string]> = [["all", "全部"], ["unlocked", "已解锁"], ["progress", "进行中"], ["locked", "待解锁"]];
const ACHIEVEMENT_CATEGORY_FILTERS: Array<[AchievementBrowseCategory | "all", string]> = [["all", "全部类别"], ["guard", "Streak"], ["project", "项目"], ["record", "记录"], ["decision", "决议"], ["custom", "自设"], ["honor", "荣誉"]];
const JOURNEY_FILTERS: Array<[JourneyEventType | "all", string]> = [["all", "全部"], ["guard", "Streak"], ["project", "项目"], ["record", "纪录"], ["decision", "决议"], ["life", "自设"]];

export interface JourneyTimelineMonth {
  month: string;
  events: JourneyEvent[];
  track: "left" | "right";
}

export interface JourneyTimelineYear {
  year: string;
  left: JourneyTimelineMonth[];
  right: JourneyTimelineMonth[];
}

/** Group timeline events into independent odd/even month tracks. */
export function groupJourneyEventsByYearTracks(events: JourneyEvent[]): JourneyTimelineYear[] {
  const years = new Map<string, Map<string, JourneyEvent[]>>();
  events.forEach((event) => {
    const year = event.date.slice(0, 4);
    const month = event.date.slice(0, 7);
    const months = years.get(year) ?? new Map<string, JourneyEvent[]>();
    const bucket = months.get(month) ?? [];
    bucket.push(event);
    months.set(month, bucket);
    years.set(year, months);
  });
  return [...years.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([year, months]) => {
      const toMonth = ([month, items]: [string, JourneyEvent[]]): JourneyTimelineMonth => ({
        month,
        events: items.slice().sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
        track: Number(month.slice(5)) % 2 === 1 ? "left" : "right"
      });
      const all = [...months.entries()].map(toMonth).sort((a, b) => a.month.localeCompare(b.month));
      return { year, left: all.filter((item) => item.track === "left"), right: all.filter((item) => item.track === "right") };
    });
}

export function renderJourneyWorkspace(plugin: SmartHomepagePlugin, parent: HTMLElement, data: AchievementWorkspace): void {
  const shell = parent.createDiv("sws-journey-workspace");
  const heading = shell.createDiv("sws-journey-heading");
  const copy = heading.createDiv();
  copy.createEl("h2", { text: "成就" });
  copy.createDiv({ text: "长期成果与已经发生的成长轨迹", cls: "smart-homepage-muted" });
  const tabs = createToolbar(heading, { label: "成就视图", className: "sws-journey-tabs" });
  createButton(tabs, { text: "刷新", onClick: () => plugin.reconcileJourneySources() });
  const visibleTabs: Array<{ id: "achievements" | "timeline"; label: string }> = [
    { id: "achievements", label: "成就" },
    { id: "timeline", label: "年表" }
  ];
  visibleTabs.forEach((tab) => createButton(tabs, {
    text: tab.label,
    className: plugin.journeyTab === tab.id ? "is-active" : undefined,
    pressed: plugin.journeyTab === tab.id,
    onClick: () => plugin.setJourneyTab(tab.id)
  }));
  if (plugin.journeyTab === "achievements") renderAchievements(plugin, shell, data);
  else renderTimeline(plugin, shell, data);
}

export function patchJourneyWorkspace(plugin: SmartHomepagePlugin, root: HTMLElement, data: AchievementWorkspace): boolean {
  const current = root.querySelector<HTMLElement>(".sws-journey-workspace");
  if (plugin.workspaceLevel !== "journey" || !current) return false;
  const scroller = root.closest<HTMLElement>(".view-content") ?? root.parentElement;
  const scrollTop = scroller?.scrollTop ?? 0;
  const staging = document.createElement("div");
  renderJourneyWorkspace(plugin, staging, data);
  current.replaceWith(staging.firstElementChild!);
  if (scroller) scroller.scrollTop = scrollTop;
  return true;
}

function renderAchievements(plugin: SmartHomepagePlugin, parent: HTMLElement, data: AchievementWorkspace): void {
  const unlocked = data.progress.filter((item) => item.unlocked);
  const month = data.facts.today.slice(0, 7);
  const dashboard = parent.createDiv("sws-achievement-dashboard");
  const summary = dashboard.createDiv("sws-achievement-highlight is-summary");
  summary.createSpan({ text: "已达成" });
  summary.createDiv({ text: `${unlocked.length} / ${data.progress.length}`, cls: "sws-journey-number is-streak" });
  summary.createSpan({ text: `本月新增 ${unlocked.filter((item) => item.unlockAt.startsWith(month)).length}`, cls: "sws-journey-meta" });
  createButton(summary, { text: "新建成就", onClick: () => plugin.openAchievementEditor(null, data) });

  renderAchievementHighlights(dashboard, data);
  renderPersonalRecords(parent, data);
  renderAchievementFilters(plugin, parent);

  const wall = parent.createDiv("sws-achievement-wall");
  const wallHeading = wall.createDiv("sws-achievement-wall-heading");
  wallHeading.createEl("h3", { text: plugin.journeyAchievementStatusFilter === "unlocked" ? "已解锁陈列" : "勋章墙" });
  if (plugin.journeyAchievementStatusFilter === "unlocked") wallHeading.createSpan({ text: "按最近获得排序", cls: "sws-journey-note" });
  const grid = wall.createDiv("sws-achievement-badge-grid");
  const entries = achievementWallEntries(
    data.progress,
    data.facts,
    plugin.journeyAchievementStatusFilter,
    plugin.journeyAchievementCategoryFilter,
    plugin.settings.showLockedAchievements,
    data.projectDisplayOverrides
  );
  grid.toggleClass("is-trophy-view", plugin.journeyAchievementStatusFilter === "unlocked");
  if (!entries.length) grid.createDiv({ text: "当前筛选下暂无成就。", cls: "smart-homepage-empty" });
  entries.forEach((entry) => entry.kind === "project"
    ? renderProjectBadge(plugin, grid, entry.group, entry.status, data.facts.today)
    : renderAchievementBadge(plugin, grid, entry.item, entry.status, data));
  plugin.renderInstrumentation.increment("journey");
}

function renderAchievementFilters(plugin: SmartHomepagePlugin, parent: HTMLElement): void {
  const bar = parent.createDiv("sws-achievement-filter-bar");
  const statusGroup = bar.createDiv("sws-achievement-status-filters");
  statusGroup.createSpan({ text: "状态", cls: "sws-journey-filter-label" });
  const chips = createToolbar(statusGroup, { label: "成就状态", className: "sws-achievement-filter-chips" });
  ACHIEVEMENT_STATUS_FILTERS.forEach(([value, label]) => createButton(chips, {
    text: label,
    className: plugin.journeyAchievementStatusFilter === value ? "is-active" : undefined,
    pressed: plugin.journeyAchievementStatusFilter === value,
    onClick: () => plugin.setJourneyAchievementStatusFilter(value)
  }));

  const categoryLabel = bar.createEl("label", { cls: "sws-achievement-category-filter" });
  categoryLabel.createSpan({ text: "类别", cls: "sws-journey-filter-label" });
  const select = categoryLabel.createEl("select", { attr: { "aria-label": "成就类别" } });
  ACHIEVEMENT_CATEGORY_FILTERS.forEach(([value, label]) => {
    const option = select.createEl("option", { text: label });
    option.value = value;
  });
  select.value = plugin.journeyAchievementCategoryFilter;
  select.addEventListener("change", () => void plugin.setJourneyAchievementCategoryFilter(select.value as AchievementBrowseCategory | "all"));
}

function renderAchievementHighlights(parent: HTMLElement, data: AchievementWorkspace): void {
  const highlights = parent;
  const recent = recentAchievementProgress(data.progress, 2);
  const recentCard = highlights.createDiv("sws-achievement-highlight is-recent");
  recentCard.createSpan({ text: "最近获得" });
  if (!recent.length) recentCard.createDiv({ text: "尚无已记录的成就", cls: "smart-homepage-muted" });
  recent.forEach((item) => {
    const row = recentCard.createDiv("sws-achievement-recent-item");
    const icon = row.createSpan({ cls: "sws-achievement-recent-icon", attr: { "aria-hidden": "true" } });
    setIcon(icon, "award");
    const copy = row.createDiv();
    copy.createSpan({ text: journeyDisplayTitle(item.definition.title), cls: "sws-journey-title" });
    copy.createSpan({ text: item.unlockAt, cls: "sws-journey-meta" });
  });

  const streak = highlights.createDiv("sws-achievement-highlight is-streak");
  streak.createSpan({ text: "当前 Streak" });
  streak.createDiv({ text: `${data.facts.guardCurrent}日`, cls: `sws-journey-number is-streak${data.facts.guardCurrent === 0 ? " is-zero" : ""}` });
  streak.createDiv({ text: `最佳 ${data.facts.guardBest}日`, cls: "sws-journey-note" });

  const next = nextAchievementProgress(data.progress);
  const nextCard = highlights.createDiv("sws-achievement-highlight is-next");
  nextCard.createSpan({ text: "下一成就" });
  if (!next) nextCard.createDiv({ text: "当前成就均已达成", cls: "sws-journey-title" });
  else {
    nextCard.createDiv({ text: journeyDisplayTitle(next.definition.title), cls: "sws-journey-title" });
    nextCard.createDiv({ text: `${format(next.current)} / ${format(next.target)}`, cls: "sws-achievement-status" });
    const progress = nextCard.createDiv("sws-achievement-progress");
    progress.createDiv().style.width = `${progressPercent(next)}%`;
  }
}

function renderPersonalRecords(parent: HTMLElement, data: AchievementWorkspace): void {
  const section = parent.createDiv("sws-achievement-records");
  section.createSpan({ text: "个人纪录", cls: "sws-achievement-records-label" });
  const list = section.createDiv("sws-achievement-record-grid");
  const records = achievementPersonalRecords(data.facts);
  if (!records.length) list.createDiv({ text: "积累第一条可验证纪录后会显示在这里。", cls: "smart-homepage-empty" });
  records.forEach((record) => {
    const item = list.createDiv("sws-achievement-record");
    item.createSpan({ text: record.label === "最佳守成" ? "最佳 Streak" : record.label });
    item.createSpan({ text: `${record.value}${record.unit}`, cls: "sws-journey-number is-record" });
  });
}

function renderAchievementBadge(plugin: SmartHomepagePlugin, parent: HTMLElement, item: AchievementProgress, status: AchievementBrowseStatus, data: AchievementWorkspace): void {
  const state = achievementBrowseVisualState(status);
  const title = journeyDisplayTitle(item.definition.title);
  const honor = isHonorAchievement(item.definition);
  const animate = !honor && plugin.shouldAnimateAchievement(item.definition.id, item.unlockAt, data.facts.today);
  const badge = parent.createEl("details", { cls: `sws-achievement-badge is-${state} is-${item.definition.importance}${item.definition.category === "custom" ? " is-custom" : ""}${honor ? " is-honor" : ""}${animate ? " is-just-unlocked" : ""}` });
  const summary = badge.createEl("summary", { attr: { "aria-label": `查看成就详情：${title}` } });
  appendBadgeMark(plugin, summary, item.definition.imagePath ?? "", state, title);
  const copy = summary.createDiv("sws-achievement-badge-copy");
  copy.createSpan({ text: title, cls: "sws-journey-title", attr: { title } });
  copy.createSpan({ text: status === "unlocked" ? (item.unlockDateKnown ? item.unlockAt : "已达成") : status === "progress" ? `${format(item.current)} / ${format(item.target)}` : "待解锁", cls: "sws-journey-meta" });
  if (!honor && !item.unlocked && !item.unavailableReason) {
    const progress = summary.createDiv("sws-achievement-badge-progress");
    progress.createDiv().style.width = `${progressPercent(item)}%`;
  }
  const detail = badge.createDiv("sws-achievement-badge-detail");
  if (item.definition.description) detail.createDiv({ text: item.definition.description, cls: "sws-achievement-condition" });
  if (honor && item.definition.sourcePath) detail.createDiv({ text: `来源 · ${item.definition.sourcePath}`, cls: "sws-achievement-meta" });
  if (item.decisionDate) detail.createDiv({ text: `决议日期 · ${item.decisionDate}`, cls: "sws-achievement-meta" });
  renderAchievementStatus(detail, item);
  renderAchievementActions(plugin, detail, item, data);
}

function renderProjectBadge(plugin: SmartHomepagePlugin, parent: HTMLElement, group: ProjectAchievementGroup, status: AchievementBrowseStatus, today: string): void {
  const state = achievementBrowseVisualState(status);
  const projectTitle = journeyDisplayTitle(group.projectName);
  const completion = group.achievements.find((item) => item.definition.condition?.type === "project-complete");
  const animate = group.achievements.some((item) => plugin.shouldAnimateAchievement(item.definition.id, item.unlockAt, today));
  const badge = parent.createEl("details", { cls: `sws-achievement-badge sws-project-badge is-${state}${animate ? " is-just-unlocked" : ""}`, attr: { "data-project-achievement": group.projectId } });
  const summary = badge.createEl("summary", { attr: { "aria-label": `查看项目成就详情：${projectTitle}` } });
  appendBadgeMark(plugin, summary, group.imagePath, state, projectTitle, group.cover);
  const copy = summary.createDiv("sws-achievement-badge-copy");
  copy.createSpan({ text: projectTitle, cls: "sws-journey-title", attr: { title: projectTitle } });
  copy.createSpan({ text: status === "unlocked" ? `已结项${completion?.unlockAt ? ` · ${completion.unlockAt}` : ""}` : group.projectSummary, cls: "sws-journey-meta" });
  const detail = badge.createDiv("sws-achievement-badge-detail");
  if (group.projectDescription) detail.createDiv({ text: group.projectDescription, cls: "sws-achievement-condition" });
  detail.createDiv({ text: status === "unlocked" ? (completion?.unlockAt ? `真实结项日期 · ${completion.unlockAt}` : "项目已结项") : group.projectSummary, cls: "sws-achievement-status" });
  const actions = createToolbar(detail, { label: `${projectTitle} 成就操作`, className: "sws-achievement-tools" });
  const overrideId = `project:${group.projectId}`;
  if (status === "unlocked") createButton(actions, { text: "编辑展示", onClick: () => plugin.openProjectAchievementDisplayEditor(group) });
  else {
    createButton(actions, { text: group.imagePath ? "更换图片" : "选择图片", onClick: () => plugin.openAchievementImagePicker(overrideId, group.imagePath) });
    if (group.imagePath) createButton(actions, { text: "移除图片", onClick: () => plugin.setAchievementImage(overrideId, "") });
  }
}

function appendBadgeMark(plugin: SmartHomepagePlugin, parent: HTMLElement, imagePath: string, state: "complete" | "progress" | "idle", title: string, cover?: ProjectAchievementGroup["cover"]): void {
  const src = achievementImageResourcePath(plugin.app, imagePath);
  const visual = parent.createDiv("sws-achievement-badge-visual");
  if (src) {
    const frame = visual.createEl("button", {
      cls: `sws-achievement-badge-media is-${state}`,
      attr: { type: "button", "aria-label": `查看成就图片：${title}`, title: `查看成就图片：${title}` }
    });
    const viewport = frame.createDiv("sws-achievement-badge-media-viewport");
    const image = viewport.createEl("img", { attr: { src, alt: "" } });
    image.addEventListener("error", () => { visual.empty(); appendBadgeIcon(visual, state); }, { once: true });
    const openPreview = () => plugin.openAchievementImagePreview(src, title, frame);
    frame.addEventListener("click", (event) => activateAchievementImagePreview(event, openPreview));
    frame.addEventListener("keydown", (event) => {
      if (isAchievementImagePreviewKey(event.key, event.repeat)) activateAchievementImagePreview(event, openPreview);
    });
  } else if (cover?.kind === "preset") appendBadgeIcon(visual, state, cover.icon, cover.tone);
  else appendBadgeIcon(visual, state);
}

function appendBadgeIcon(parent: HTMLElement, state: "complete" | "progress" | "idle", icon?: string, tone?: string): void {
  const mark = parent.createDiv(`sws-achievement-badge-mark is-${state}${tone ? ` is-${tone}` : ""}`);
  setIcon(mark, icon || achievementStateIcon(state));
}

function renderAchievementActions(plugin: SmartHomepagePlugin, parent: HTMLElement, item: AchievementProgress, data: AchievementWorkspace): void {
  const actions = createToolbar(parent, { label: `${journeyDisplayTitle(item.definition.title)} 成就操作`, className: "sws-achievement-tools" });
  if (item.definition.builtIn) {
    createButton(actions, { text: item.definition.imagePath ? "更换图片" : "选择图片", onClick: () => plugin.openAchievementImagePicker(item.definition.id, item.definition.imagePath) });
    if (item.definition.imagePath) createButton(actions, { text: "移除图片", onClick: () => plugin.setAchievementImage(item.definition.id, "") });
  } else {
    createButton(actions, { text: "修改", onClick: () => plugin.openAchievementEditor(item.definition, data) });
    createButton(actions, { text: item.unlocked ? "归档" : "删除", onClick: () => plugin.deleteAchievement(item) });
  }
}

function renderAchievementStatus(parent: HTMLElement, item: AchievementProgress): void {
  if (item.unavailableReason) parent.createDiv({ text: item.unavailableReason, cls: "sws-achievement-unavailable" });
  else if (isHonorAchievement(item.definition)) parent.createDiv({ text: `达成日期 · ${item.definition.achievedAt}`, cls: "sws-achievement-status" });
  else if (item.unlocked) parent.createDiv({ text: item.unlockDateKnown ? `达成日期 · ${item.unlockAt}` : "已达成 · 历史日期未知", cls: "sws-achievement-status" });
  else parent.createDiv({ text: `${format(item.current)} / ${format(item.target)}`, cls: "sws-achievement-status" });
}

function progressPercent(item: AchievementProgress): number {
  return Math.max(0, Math.min(100, item.target ? item.current / item.target * 100 : 0));
}

function renderTimeline(plugin: SmartHomepagePlugin, parent: HTMLElement, data: AchievementWorkspace): void {
  renderFilters(parent, JOURNEY_FILTERS, plugin.journeyTimelineFilter, (value) => void plugin.setJourneyTimelineFilter(value));
  const list = parent.createDiv("sws-journey-timeline");
  const events = data.events.filter((event) => plugin.journeyTimelineFilter === "all" || event.type === plugin.journeyTimelineFilter);
  if (!events.length) list.createDiv({ text: "尚无此类成就历史。", cls: "smart-homepage-empty" });
  groupJourneyEventsByYearTracks(events).forEach((year) => {
    const yearSection = list.createDiv("sws-journey-year-section");
    yearSection.dataset.year = year.year;
    yearSection.createEl("h3", { text: year.year, cls: "sws-journey-year" });
    const tracks = yearSection.createDiv("sws-journey-tracks");
    tracks.createDiv("sws-journey-spine");
    renderTimelineTrack(plugin, tracks.createDiv("sws-journey-track is-left"), year.left, data);
    renderTimelineTrack(plugin, tracks.createDiv("sws-journey-track is-right"), year.right, data);
  });
}

function renderTimelineTrack(plugin: SmartHomepagePlugin, parent: HTMLElement, months: JourneyTimelineMonth[], data: AchievementWorkspace): void {
  months.forEach((month) => {
    const monthSection = parent.createDiv("sws-journey-month-section");
    monthSection.createEl("h4", { text: `${Number(month.month.slice(5))}月`, cls: "sws-journey-month" });
    let date = "";
    let dateGroup: HTMLElement | null = null;
    month.events.forEach((event) => {
      if (event.date !== date) {
        date = event.date;
        dateGroup = monthSection.createDiv("sws-journey-date-group");
        dateGroup.createEl("h5", { text: event.date.slice(8), cls: "sws-journey-date", attr: { "aria-label": event.date } });
      }
      const row = dateGroup!.createEl("details", { cls: `sws-journey-event is-${event.importance} is-type-${event.type}` });
      const summary = row.createEl("summary");
      const marker = summary.createSpan({ cls: "sws-journey-event-marker", attr: { "aria-hidden": "true" } });
      setIcon(marker, event.importance === "landmark" ? "star" : "diamond");
      summary.createSpan({ text: journeyDisplayTitle(journeyEventCurrentTitle(event, data)), cls: "sws-journey-title is-event" });
      const detail = row.createDiv("sws-journey-event-detail");
      if (event.description) detail.createDiv({ text: event.description });
      if (event.sourcePath || event.sourceId) {
        const resolved = resolveAchievementSource(event, data, (path) => plugin.app.vault.getAbstractFileByPath(path) instanceof TFile);
        // Missing/moved sources remain readable but do not create a dead action.
        if (resolved) createButton(detail, { text: "查看源文件", className: "smart-homepage-file-link", onClick: () => plugin.openFile(resolved.path) });
      }
    });
  });
}

function journeyEventCurrentTitle(event: AchievementWorkspace["events"][number], data: AchievementWorkspace): string {
  if (event.sourceType === "project" && event.type === "project") {
    const project = resolveProjectSource(data.facts.projects, event.sourceId, event.sourcePath);
    if (project && event.id.endsWith(":completed")) return `${project.name} 项目结项`;
  }
  const achievement = data.progress.find((item) => item.journeyEvent?.id === event.id);
  return achievement ? `成就达成：${achievement.definition.title}` : event.title;
}

function renderFilters<T extends string>(parent: HTMLElement, options: Array<[T, string]>, active: T, select: (value: T) => void): void {
  const filters = createToolbar(parent, { label: "年表筛选", className: "sws-journey-filters" });
  options.forEach(([value, label]) => createButton(filters, { text: label, className: active === value ? "is-active" : undefined, pressed: active === value, onClick: () => select(value) }));
}

function format(value: number): string { return Number.isInteger(value) ? String(value) : value.toFixed(1); }
