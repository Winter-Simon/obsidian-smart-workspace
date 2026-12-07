import { App, Menu, Modal, Notice } from "obsidian";
import type { DailyGapHistoryEntry } from "../data/daily-gap";
import { historicalRecordLabel } from "../data/daily-gap";
import { acknowledgedHistoricalProjectEntries, pendingHistoricalGapEntries, pendingHistoricalProjectCount } from "../render/status-rail-state";
import { navigateFromDailyGap } from "./daily-gap-navigation";
import type { DailyGapSnapshot } from "../data/daily-sidecar";
import { DateInputModal } from "./modals";
import { addDateOnlyDays, todayDateOnly } from "../utils/date";

export type DailyGapResponseAction = "complete" | "defer" | "abandon";
export type DailyGapProjectResponseAction = "acknowledge" | "note" | "undo";
export interface DailyGapHistoryHandlers {
  openDate: (date: string) => void;
  backfillDate: (date: string) => void;
  pickBackfillDate: () => void;
  respond: (date: string, itemId: string, action: DailyGapResponseAction, targetDate?: string) => Promise<DailyGapHistoryEntry[]>;
  respondProject: (date: string, projectId: string, action: DailyGapProjectResponseAction, note?: string) => Promise<DailyGapHistoryEntry[]>;
  openProject?: (projectId: string) => void;
}

export class DailyGapHistoryModal extends Modal {
  private entries: readonly DailyGapHistoryEntry[];
  private busy = false;
  private showAcknowledged = false;

  constructor(app: App, entries: readonly DailyGapHistoryEntry[], private readonly handlers: DailyGapHistoryHandlers) {
    super(app);
    this.entries = entries;
  }

  onOpen(): void {
    this.modalEl.addClass("sws-gap-history-modal");
    this.titleEl.setText("缺口记录");
    this.renderContent();
  }

  private renderContent(): void {
    this.contentEl.empty();
    const intro = this.contentEl.createDiv("sws-gap-history-intro");
    intro.createDiv({ text: "过去 14 日", cls: "sws-gap-history-kicker" });
    const backfill = intro.createEl("button", { text: "补录历史实录…", cls: "sws-gap-history-backfill", attr: { type: "button", "aria-label": "选择任意过去日期补录实录" } });
    backfill.addEventListener("click", () => this.navigate(() => this.handlers.pickBackfillDate()));
    intro.createDiv({ cls: "sws-gap-history-note", text: this.showAcknowledged
      ? "已确认的项目只供追溯，可修改说明或撤销确认；历史未完成事实与评分不变。"
      : "这里只显示尚待处理的缺口；确认后立即退出此列表，历史记录仍会保留。" });
    const archived = acknowledgedHistoricalProjectEntries(this.entries);
    if (archived.length) {
      const toggle = intro.createEl("button", {
        text: this.showAcknowledged ? "返回待处理" : `查看已确认 · ${archived.reduce((count, entry) => count + (entry.snapshot.projectItems?.filter(item => item.state === "unadvanced" && item.response).length ?? 0), 0)}`,
        cls: "sws-gap-history-history-toggle",
        attr: { type: "button", "aria-pressed": String(this.showAcknowledged) }
      });
      toggle.addEventListener("click", () => {
        this.showAcknowledged = !this.showAcknowledged;
        this.renderContent();
        this.contentEl.querySelector<HTMLButtonElement>(".sws-gap-history-history-toggle")?.focus();
      });
    }
    const shown = this.showAcknowledged ? archived : pendingHistoricalGapEntries(this.entries);
    if (!shown.length) {
      this.contentEl.createDiv({ cls: "sws-gap-history-empty", text: this.showAcknowledged
        ? "过去 14 日没有已确认的项目。" : "暂无待处理缺口。" });
      return;
    }
    const list = this.contentEl.createDiv("sws-gap-history-list");
    for (const entry of shown) this.renderDay(list, entry);
  }

  private renderDay(list: HTMLElement, entry: DailyGapHistoryEntry): void {
    const snapshot = entry.snapshot;
    const day = list.createDiv("sws-gap-history-day");
    const head = day.createDiv("sws-gap-history-head");
    const date = head.createDiv("sws-gap-history-date");
    date.createEl("strong", { text: historyDateLabel(entry.date) });
    date.createSpan({ text: entry.date.slice(0, 4), cls: "sws-gap-history-year" });
    const headActions = head.createDiv("sws-gap-history-head-actions");
    headActions.createSpan({ text: dayStateLabel(snapshot.dayState), cls: `sws-gap-history-state is-${snapshot.dayState}` });
    const diary = headActions.createEl("button", { text: "打开日记", cls: "sws-gap-history-open-diary", attr: { type: "button" } });
    diary.addEventListener("click", () => this.navigate(() => this.handlers.openDate(entry.date)));
    const backfill = headActions.createEl("button", { text: "补录实录", cls: "sws-gap-history-open-diary", attr: { type: "button", "aria-label": `补录 ${entry.date} 的实录` } });
    backfill.addEventListener("click", () => this.navigate(() => this.handlers.backfillDate(entry.date)));

    const pendingResponses = unresolvedPendingCount(snapshot);
    const metrics = day.createDiv("sws-gap-history-metrics");
    historyMetric(metrics, String(pendingResponses), "待回应");
    historyMetric(metrics, String(snapshot.projects.unadvanced), "项目未推进");
    if (snapshot.projects.unadvanced) historyMetric(metrics, String(pendingHistoricalProjectCount(snapshot)), "待确认项目");
    historyMetric(metrics, historicalRecordLabel(entry), "实录");

    const unresolved = this.showAcknowledged ? [] : snapshot.commitmentItems?.filter((item) => item.state === "unresolved" && !item.response) ?? [];
    const unadvanced = snapshot.projectItems?.filter((item) => item.state === "unadvanced" && Boolean(item.response) === this.showAcknowledged) ?? [];
    if (!unresolved.length && !unadvanced.length) return;
    const details = day.createDiv("sws-gap-history-details");
    if (unresolved.length) {
      const group = details.createDiv("sws-gap-history-detail-group");
      group.createDiv({ text: "未回应事项", cls: "sws-gap-history-detail-label" });
      unresolved.forEach((item) => this.renderCommitment(group, entry.date, item));
    }
    if (unadvanced.length) {
      const group = details.createDiv("sws-gap-history-detail-group");
      group.createDiv({ text: this.showAcknowledged ? "已确认项目" : "未推进项目", cls: "sws-gap-history-detail-label" });
      unadvanced.forEach((item) => this.renderProject(group, entry.date, item));
    }
  }

  private renderProject(parent: HTMLElement, date: string, item: NonNullable<DailyGapSnapshot["projectItems"]>[number]): void {
    const row = parent.createDiv("sws-gap-history-project");
    row.toggleClass("is-responded", Boolean(item.response));
    const body = row.createDiv("sws-gap-history-project-body");
    body.createDiv({ text: item.projectName, cls: "sws-gap-history-project-name" });
    item.actions.slice(0, 2).forEach((action) => body.createDiv({ text: action, cls: "sws-gap-history-project-action" }));
    if (item.response) {
      body.createSpan({ text: item.response.note ? "已记录说明" : "已确认", cls: "sws-gap-history-project-response" });
      if (item.response.note) body.createDiv({ text: item.response.note, cls: "sws-gap-history-project-note" });
    }
    const actions = row.createDiv("sws-gap-history-project-actions");
    const button = (text: string, cls: string, onClick: () => void) => {
      const el = actions.createEl("button", { text, cls, attr: { type: "button" } });
      el.addEventListener("click", onClick);
      return el;
    };
    if (!item.response) {
      button("我知道了", "sws-gap-history-project-ack", () => void this.respondProject(date, item.projectId, "acknowledge"));
      button("补充说明", "sws-gap-history-project-edit", () => this.showProjectNoteEditor(row, date, item.projectId, ""));
    } else {
      const expand = button("展开", "sws-gap-history-project-expand", () => {
        const expanded = !row.hasClass("is-expanded");
        row.toggleClass("is-expanded", expanded);
        expand.setText(expanded ? "收起" : "展开");
        expand.setAttr("aria-expanded", String(expanded));
      });
      expand.setAttr("aria-expanded", "false");
      button("修改说明", "sws-gap-history-project-edit", () => this.showProjectNoteEditor(row, date, item.projectId, item.response?.note ?? ""));
      button("撤销确认", "sws-gap-history-project-undo", () => void this.respondProject(date, item.projectId, "undo"));
    }
    if (this.handlers.openProject) {
      const open = button("打开项目", "sws-gap-history-project-open", () => this.navigate(() => this.handlers.openProject?.(item.projectId)));
      open.setAttr("aria-label", "打开项目：" + item.projectName);
    }
  }

  private showProjectNoteEditor(row: HTMLElement, date: string, projectId: string, current: string): void {
    if (this.busy || row.hasClass("is-editing")) return;
    row.addClass("is-editing");
    const editor = row.createDiv("sws-gap-history-project-editor");
    const input = editor.createEl("textarea", { attr: { rows: "2", maxlength: "500", "aria-label": "项目缺口补充说明", placeholder: "未完成的原因或后续调整（选填）" } });
    input.value = current;
    const actions = editor.createDiv("sws-gap-history-project-editor-actions");
    const cancel = actions.createEl("button", { text: "取消", attr: { type: "button" } });
    cancel.addEventListener("click", () => { editor.remove(); row.removeClass("is-editing"); });
    const save = actions.createEl("button", { text: "保存回应", cls: "sws-gap-history-project-save", attr: { type: "button" } });
    save.addEventListener("click", () => void this.respondProject(date, projectId, "note", input.value));
    input.focus();
  }

  private async respondProject(date: string, projectId: string, action: DailyGapProjectResponseAction, note?: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      this.entries = await this.handlers.respondProject(date, projectId, action, note);
      if (this.showAcknowledged && !acknowledgedHistoricalProjectEntries(this.entries).length) this.showAcknowledged = false;
      this.renderContent();
    } catch (error) {
      new Notice(error instanceof Error ? error.message : "回应保存失败，请重试。");
    } finally {
      this.busy = false;
    }
  }

  private navigate(open: () => void): void {
    // Close the reminder before navigation, for both diary and project links.
    navigateFromDailyGap(() => this.close(), open);
  }

  private renderCommitment(parent: HTMLElement, date: string, item: NonNullable<DailyGapSnapshot["commitmentItems"]>[number]): void {
    const row = parent.createDiv("sws-gap-history-commitment");
    const copy = row.createDiv("sws-gap-history-commitment-copy");
    copy.createSpan({ text: item.title, cls: "sws-gap-history-detail-item is-unresolved" });
    if (item.response) {
      copy.createSpan({ text: responseLabel(item.response), cls: "sws-gap-history-response" });
      return;
    }
    const respond = row.createEl("button", { text: "回应", cls: "sws-gap-history-respond", attr: { type: "button", "aria-label": `回应：${item.title}` } });
    respond.addEventListener("click", (event) => this.openResponseMenu(event, date, item.id));
  }

  private openResponseMenu(event: MouseEvent, date: string, itemId: string): void {
    const menu = new Menu();
    menu.addItem((item) => item.setTitle("补做完成").setIcon("check").onClick(() => void this.respond(date, itemId, "complete")));
    menu.addSeparator();
    const today = todayDateOnly();
    const tomorrow = addDateOnlyDays(today, 1)!;
    menu.addItem((item) => item.setTitle("延期到今天").setIcon("calendar-check").onClick(() => void this.respond(date, itemId, "defer", today)));
    menu.addItem((item) => item.setTitle("延期到明天").setIcon("calendar-plus").onClick(() => void this.respond(date, itemId, "defer", tomorrow)));
    menu.addItem((item) => item.setTitle("延期到指定日期…").setIcon("calendar-arrow-down").onClick(() => {
      new DateInputModal(this.app, "回应过去事项 · 延期到", today, async (targetDate) => {
        await this.respond(date, itemId, "defer", targetDate);
      }).open();
    }));
    menu.addSeparator();
    menu.addItem((item) => item.setTitle("明确不做").setIcon("circle-off").onClick(() => void this.respond(date, itemId, "abandon")));
    menu.showAtMouseEvent(event);
  }

  private async respond(date: string, itemId: string, action: DailyGapResponseAction, targetDate?: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      this.entries = await this.handlers.respond(date, itemId, action, targetDate);
      this.renderContent();
    } finally {
      this.busy = false;
    }
  }
}

function unresolvedPendingCount(snapshot: DailyGapSnapshot): number {
  const items = snapshot.commitmentItems?.filter((item) => item.state === "unresolved");
  return items ? items.filter((item) => !item.response).length : snapshot.commitments.unresolved;
}

function responseLabel(response: NonNullable<NonNullable<DailyGapSnapshot["commitmentItems"]>[number]["response"]>): string {
  if (response.kind === "completed-late") return "已补做";
  if (response.kind === "deferred") return response.targetDate ? `已延期至 ${response.targetDate}` : "已延期";
  return "已明确不做";
}

function historyMetric(parent: HTMLElement, value: string, label: string): void {
  const metric = parent.createDiv("sws-gap-history-metric");
  metric.createEl("strong", { text: value });
  metric.createSpan({ text: label });
}

function historyDateLabel(date: string): string {
  const parsed = new Date(`${date}T12:00:00`);
  const weekday = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][parsed.getDay()] ?? "";
  return `${Number(date.slice(5, 7))} 月 ${Number(date.slice(8, 10))} 日 · ${weekday}`;
}

function dayStateLabel(state: DailyGapHistoryEntry["snapshot"]["dayState"]): string {
  if (state === "no-commitment") return "无承诺";
  if (state === "progressed") return "有推进";
  if (state === "progressed-no-record") return "有推进 · 无实录";
  if (state === "resolved-no-progress") return "已重新决定";
  return "无推进";
}
