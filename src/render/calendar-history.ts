import { t } from "../i18n/messages";
import type { WeekDiaryDay } from "../data/diary";

/** Original journal text, with no source mutation or data loading. */
export function renderCalendarHistory(staging: HTMLElement, day: Pick<WeekDiaryDay, "recordRaw">): void {
  const recordText = day.recordRaw.trim();
  const reading = staging.createDiv("sws-calendar-inspector-reading");
  const readingHead = reading.createDiv("sws-calendar-inspector-section-head");
  const readingTitle = readingHead.createDiv("sws-calendar-inspector-section-title");
  readingTitle.createSpan({ text: t("calendar.journal"), cls: "sws-calendar-inspector-section-kicker" });
  readingTitle.createSpan({ text: recordText ? t("calendar.daySummary") : t("calendar.noDaySummary"), cls: "sws-calendar-inspector-section-caption" });
  if (recordText) {
    const characters = recordText.replace(/\s/g, "").length;
    const paragraphs = recordText.split(/\n\s*\n/).filter(Boolean).length;
    readingHead.createSpan({ text: t("calendar.summaryLength", { characters, paragraphs }), cls: "sws-calendar-inspector-section-meta" });
  }
  const recordCard = reading.createDiv("sws-calendar-inspector-record-card");
  recordCard.createDiv({ text: recordText || t("calendar.noJournal"), cls: "sws-calendar-inspector-record" });
  if (!recordText) {
    recordCard.addClass("is-empty");
    recordCard.createDiv({ text: t("calendar.journalHelp"), cls: "sws-calendar-inspector-empty-note" });
  }
}
