import type { WeekDiaryDay } from "../data/diary";
import type { SmartHomepageSettings } from "../settings/model";
import { stripThoughtDisplayOrdinal } from "./calendar-presentation";

/** Original V1 reading presentation; no Todo, source mutation or data loading. */
export function renderCalendarHistory(staging: HTMLElement, day: Pick<WeekDiaryDay, "recordRaw" | "thoughts">, section: "record" | "reflection", thoughtExpansion: SmartHomepageSettings["calendarThoughtDefaultExpansion"]): void {
  if (section === "record") {
    const recordText = day.recordRaw.trim();
    const reading = staging.createDiv("sws-calendar-inspector-reading");
    const readingHead = reading.createDiv("sws-calendar-inspector-section-head");
    const readingTitle = readingHead.createDiv("sws-calendar-inspector-section-title");
    readingTitle.createSpan({ text: "实录", cls: "sws-calendar-inspector-section-kicker" });
    readingTitle.createSpan({ text: recordText ? "这一天留下的摘要" : "这一天还没有留下摘要", cls: "sws-calendar-inspector-section-caption" });
    if (recordText) {
      const characters = recordText.replace(/\s/g, "").length;
      const paragraphs = recordText.split(/\n\s*\n/).filter(Boolean).length;
      readingHead.createSpan({ text: `${characters} 字 · ${paragraphs} 段`, cls: "sws-calendar-inspector-section-meta" });
    }
    const recordCard = reading.createDiv("sws-calendar-inspector-record-card");
    recordCard.createDiv({ text: recordText || "尚无实录", cls: "sws-calendar-inspector-record" });
    if (!recordText) {
      recordCard.addClass("is-empty");
      recordCard.createDiv({ text: "收卷时写下一段短实录，作为这一天的总领。", cls: "sws-calendar-inspector-empty-note" });
    }
  } else {
    if (day.thoughts.length) {
      const thoughtHead = staging.createDiv("sws-calendar-inspector-section-head");
      const thoughtTitle = thoughtHead.createDiv("sws-calendar-inspector-section-title");
      thoughtTitle.createSpan({ text: "思论", cls: "sws-calendar-inspector-section-kicker" });
      thoughtTitle.createSpan({ text: "专题与问题", cls: "sws-calendar-inspector-section-caption" });
      thoughtHead.createSpan({ text: `${day.thoughts.length} 则`, cls: "sws-calendar-inspector-section-meta" });
    }
    day.thoughts.forEach((thought, thoughtIndex) => {
      const thoughtSection = staging.createDiv("sws-calendar-inspector-thought");
      thoughtSection.dataset.thoughtIndex = String(thoughtIndex);
      const details = thoughtSection.createEl("details");
      details.open = thoughtExpansion === "all" || (thoughtExpansion === "first" && thoughtIndex === 0);
      const summary = details.createEl("summary");
      summary.createSpan({ text: String(thoughtIndex + 1).padStart(2, "0"), cls: "sws-calendar-inspector-thought-index" });
      const summaryCopy = summary.createDiv("sws-calendar-inspector-thought-summary");
      summaryCopy.createEl("h3", { text: stripThoughtDisplayOrdinal(thought.title) });
      if (thought.subtitles.length) {
        summaryCopy.createDiv({ text: thought.subtitles.slice(0, 2).join(" · "), cls: "sws-calendar-inspector-thought-preview" });
      }
      const cue = summary.createSpan({ text: details.open ? "收起" : "展开", cls: "sws-calendar-inspector-thought-cue" });
      details.addEventListener("toggle", () => cue.setText(details.open ? "收起" : "展开"));
      const bodyCard = details.createDiv("sws-calendar-inspector-thought-body");
      if (thought.subtitles.length) {
        const subtitles = bodyCard.createDiv("sws-calendar-inspector-thought-subtitles");
        thought.subtitles.forEach((subtitle) => subtitles.createDiv({ text: subtitle }));
      }
      bodyCard.createDiv({ text: thought.content.join("\n").trim() || "（无正文）", cls: "sws-calendar-inspector-thought-copy" });
    });
    if (!day.thoughts.length) {
      const emptyThought = staging.createDiv("sws-calendar-inspector-empty-card");
      emptyThought.createSpan({ text: "思论", cls: "sws-calendar-inspector-section-kicker" });
      emptyThought.createDiv({ text: "尚无思论", cls: "sws-calendar-inspector-empty-title" });
      emptyThought.createDiv({ text: "专题思考会在这里以标题索引和可展开卡片呈现。", cls: "sws-calendar-inspector-empty-note" });
    }
  }
}
