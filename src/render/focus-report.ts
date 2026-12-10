import { focusSourcePresentation } from "../focus/presentation";
import { setIcon } from "obsidian";
import type { FocusDaySummary } from "../focus/statistics";
import { focusSourceIdentity } from "../focus/statistics";
import { focusTimeline } from "../focus/report";
import { t } from "../i18n/messages";

export function focusDuration(seconds: number): string {
  const minutes = Math.max(0, Math.round(seconds / 60));
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
}
export function focusSectionHeading(parent: HTMLElement, title: string, icon: string): void {
  const heading = parent.createEl("h4", { cls: "sws-focus-report-heading" });
  setIcon(heading.createSpan({ attr: { "aria-hidden": "true" } }), icon);
  heading.createSpan({ text: title });
}
export function renderFocusBars(parent: HTMLElement, days: FocusDaySummary[], today: string): void {
  const max = Math.max(1, ...days.map(day => day.effectiveSeconds));
  const bars = parent.createDiv("sws-focus-week-bars");
  days.forEach(day => {
    const item = bars.createDiv(`sws-focus-week-day${day.date === today ? " is-today" : ""}${day.effectiveSeconds ? "" : " is-zero"}`);
    const duration = focusDuration(day.effectiveSeconds);
    item.createSpan({ text: duration, cls: `sws-focus-week-value${day.effectiveSeconds ? "" : " is-zero"}` });
    const bar = item.createDiv("sws-focus-week-bar");
    bar.setAttr("role", "img");
    bar.setAttr("aria-label", `${day.date} · ${duration}`);
    bar.style.setProperty("--sws-focus-day-ratio", `${Math.round(day.effectiveSeconds / max * 100)}%`);
    bar.setAttr("title", `${day.date} · ${duration}`);
    item.createSpan({ text: day.date.slice(5), cls: "sws-focus-week-date" });
  });
}
export function renderFocusTimeline(parent: HTMLElement, items: ReturnType<typeof focusTimeline>): void {
  const list = parent.createDiv("sws-focus-timeline");
  if (!items.length) list.createDiv({ text: t("stats.noSavedFocus"), cls: "smart-homepage-muted" });
  for (const { session, seconds } of items) {
    const row = list.createEl("details", { cls: "sws-focus-timeline-row" });
    const head = row.createEl("summary");
    const time = (value: number) => new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    head.createSpan({ text: `${time(session.startedAt)}–${time(session.endedAt ?? session.startedAt)}`, cls: "sws-focus-timeline-time" });
    setIcon(head.createSpan({ cls: "sws-focus-timeline-source", attr: { "aria-label": focusSourcePresentation(session.source).label } }), focusSourcePresentation(session.source).icon);
    head.createSpan({ text: session.subject, cls: "sws-focus-timeline-subject" });
    head.createEl("strong", { text: focusDuration(seconds) });
    const source = focusSourceIdentity(session);
    row.createDiv({ text: `${new Date(session.startedAt).toLocaleDateString()} · ${t(source.kind === "free" ? "stats.freeFocus" : source.kind === "todo" ? "stats.task" : source.kind === "weekly-focus" ? "stats.thisWeek" : "stats.project")} · ${source.label}`, cls: "smart-homepage-muted" });
    row.createDiv({ text: session.note || t("stats.noOutputRecorded"), cls: "sws-focus-timeline-note" });
  }
}
