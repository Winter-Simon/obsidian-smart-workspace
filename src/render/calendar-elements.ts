import { uiDate, uiLanguage } from "../i18n/language";
import { t } from "../i18n/messages";
import { createDetachedEl } from "../ui/create-detached-el";
import { iconButton } from "./shared";
import type { CalendarPerspective } from "../data/calendar";

/** Original Calendar presentation constructors. No Todo model, reader or writer. */
export function createCalendarWorkspaceElements(parent: HTMLElement, colors: Record<string, string>, perspective: CalendarPerspective) {
  const root = parent.createDiv("sws-calendar-workspace");
  Object.entries(colors).forEach(([key, value]) => root.style.setProperty(`--sws-calendar-color-${key}`, value));
  root.dataset.calendarPresentation = "overview"; root.dataset.calendarPerspective = perspective;
  root.addClass("is-calendar-overview");
  root.ownerDocument.defaultView!.requestAnimationFrame(() => { if (root.isConnected) root.addClass("is-calendar-ready"); });
  const content = root.createDiv("sws-calendar-content"); return { root, content };
}
export function createCalendarStage(content: HTMLElement) { return content.createDiv("sws-calendar-stage is-calendar-current"); }
export function createCalendarMonthSurface(stage: HTMLElement) {
  const surface = stage.createDiv("sws-calendar-surface sws-calendar-overview-surface is-active"); surface.dataset.calendarSurface = "overview"; return surface;
}
export function createCalendarOverviewElements(parent: HTMLElement) {
  const root = parent.createDiv("sws-calendar-overview");
  const weekdays = root.createDiv("sws-calendar-overview-weekdays");
  for (let index = 0; index < 7; index++) {
    const date = new Date(Date.UTC(2024, 0, 1 + index));
    weekdays.createSpan({ text: uiDate(date, { weekday: uiLanguage() === "zh-CN" ? "narrow" : "short", timeZone: "UTC" }), cls: index >= 5 ? "is-weekend" : "" });
  }
  const viewport = root.createDiv({ cls: "sws-calendar-week-scroll", attr: { tabindex: "0", role: "region", "aria-label": t("calendar.scroll") } });
  const grid = viewport.createDiv("sws-calendar-overview-grid"); return { root, weekdays, viewport, grid };
}
export function createCalendarOverviewDay(week: HTMLElement, options: { date: string; day: number; outside: boolean; today: boolean; selected: boolean; ariaLabel: string; month: number }) {
  const day = week.createDiv({ cls: `sws-calendar-overview-day${options.outside ? " is-outside" : " is-major-month"}${options.day === 1 ? " is-month-start" : ""}${options.today ? " is-today" : ""}${options.selected ? " is-selected" : ""}`, attr: { "data-calendar-date": options.date, "data-calendar-month": options.date.slice(0, 7) } });
  const head = day.createDiv({ cls: "sws-calendar-overview-day-head", attr: { role: "button", tabindex: "0", "aria-label": options.ariaLabel } });
  head.createSpan({ text: String(options.day), cls: "sws-calendar-overview-day-number", attr: options.day === 1 ? { "data-calendar-month-anchor": uiDate(new Date(Date.UTC(2024, options.month - 1, 1)), { month: "short", timeZone: "UTC" }) } : {} });
  if (options.today) head.createSpan({ text: t("calendar.today"), cls: "sws-calendar-overview-today" }); return { day, head };
}
export function createCalendarEventStrip(parent: HTMLElement, title: string, className: string, append = true, tooltip = true) {
  const node = createDetachedEl(parent.ownerDocument, "span"); node.className = `sws-calendar-event-strip ${className}`.trim(); node.textContent = title;
  node.setAttribute("aria-label", title); if (tooltip) node.setAttribute("title", title); if (append) parent.appendChild(node); return node;
}
export function createCalendarHeaderControls(context: HTMLElement, periodText: string, perspective: CalendarPerspective, compact = false) {
  const navigation = context.createDiv("sws-header-calendar-navigation");
  const previous = iconButton(navigation, "chevron-left", t(compact ? "calendar.previousMonth" : "calendar.previousPeriod"));
  const period = navigation.createEl("button", { text: periodText, cls: "sws-header-calendar-period", attr: { type: "button", "aria-label": t("calendar.chooseMonth"), "aria-haspopup": "dialog" } });
  const today = navigation.createEl("button", { text: t("calendar.today"), cls: "sws-header-calendar-today", attr: { type: "button" } });
  const next = iconButton(navigation, "chevron-right", t(compact ? "calendar.nextMonth" : "calendar.nextPeriod"));
  const views = context.createDiv("sws-header-calendar-views" + (compact ? " sws-p3-calendar-perspectives" : ""));
  views.setAttribute("role", "group"); views.setAttribute("aria-label", t("calendar.views"));
  const perspectives = new Map<CalendarPerspective, HTMLButtonElement>();
  for (const [value, label] of [["natural", t("calendar.thisMonth")], ["outlook", t("calendar.outlook")], ["review", t("calendar.review")]] as const) {
    const button = views.createEl("button", {
      text: label,
      cls: "sws-header-calendar-perspective" + (perspective === value ? " is-active" : ""),
      attr: { type: "button", "aria-pressed": String(perspective === value), "data-calendar-perspective": value }
    });
    perspectives.set(value, button);
  }
  const display = compact ? iconButton(views, "sliders-horizontal", t("calendar.display"), "sws-header-calendar-display")
    : views.createEl("button", { text: t("calendar.displayMenu"), cls: "sws-header-calendar-display", attr: { type: "button" } });
  display.setAttribute("aria-haspopup", "menu");
  return { previous, period, today, next, perspectives, display };
}
export function createCalendarDayInspectorFrame(content: HTMLElement, inline = false) {
  const inspector = inline
    ? content.createDiv({ cls: "sws-calendar-day-inspector sws-p3-calendar-day-inline" })
    : content.createEl("aside", { cls: "sws-calendar-day-inspector is-opening", attr: { role: "complementary", tabindex: "-1" } });
  if (!inline) inspector.addEventListener("animationend", () => inspector.removeClass("is-opening"), { once: true });
  const header = inspector.createDiv("sws-calendar-inspector-header"), copy = header.createDiv("sws-calendar-inspector-header-copy");
  const title = copy.createEl("h2"); return { inspector, header, title };
}
