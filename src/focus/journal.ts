import { TFile, normalizePath, type App } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { appendFlashnoteParagraph, ensureDiaryForDate } from "../data/diary";
import { diaryDatePath, formatDate, formatTime } from "../utils/date";
import { findHeadingSection } from "../utils/markdown";
import type { FocusJournal } from "./controller";
import type { FocusSession } from "./types";
import { FOCUS_ROOT } from "./store";
import { todoTimeBudgetView } from "./todo-time-budget";
import { unionFocusPauses } from "./smart-focus-clock";
import { uiLanguage, type UiLanguage } from "../i18n/language";

type Kind = "start" | "end";
interface Projection {
  filePath: string;
  renderedLine: string;
  writtenAt: number;
  removed?: boolean;
  pending?: { before: string; after: string };
  removal?: { before: string; after: string };
  paragraph?: { leadingBlank: boolean; trailingBlank: boolean };
}
interface RecordData { schemaVersion: 1; start?: Projection; end?: Projection; }
interface Migration {
  schemaVersion: 1; filePath: string; before: string; after: string;
  projections: Array<{ id: string; kind: Kind; line: string }>;
  done?: boolean;
}
const ROOT = `${FOCUS_ROOT}/journal`;
const markers = () => /<!--\s*sws-focus:([A-Za-z0-9_-]+):(start|end)\s*-->/g;
export const stripLegacyFocusMarkers = (text: string): string => text.replace(markers(), "");

const journalCopy = {
  "zh-CN": {
    focus: "专注", rest: "休息", paused: "暂停", interrupted: "专注中断", unknown: "追踪状态未知",
    outside: "离开允许范围", total: "累计有效专注", interruptions: "中断",
    note: "备注", overtime: "待办累计超时", minute: "分钟", second: "秒",
  },
  en: {
    focus: "Focus", rest: "Break", paused: "Paused", interrupted: "Focus interrupted", unknown: "Tracking status unknown",
    outside: "Outside allowed sites", total: "Total active focus", interruptions: "Interruptions",
    note: "Note", overtime: "Task overtime", minute: "min", second: "s",
  },
} as const;

function journalText(value: string): string {
  return value.replace(/<!--[\s\S]*?-->/g, "").replace(/[\r\n]+/g, " ").trim();
}

function journalDuration(seconds: number, language: UiLanguage): string {
  const { minute, second } = journalCopy[language];
  const whole = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(whole / 60);
  const remainder = whole % 60;
  return [minutes ? `${minutes} ${minute}` : "", remainder ? `${remainder} ${second}` : ""].filter(Boolean).join(" ") || `0 ${second}`;
}

export function renderFocusJournalLine(session: FocusSession, language = uiLanguage()): string {
  const copy = journalCopy[language];
  const subject = journalText(session.subject);
  const note = journalText(session.note);
  const when = formatTime(new Date(session.startedAt));
  const minutes = `${Math.max(1, Math.round(session.effectiveFocusSeconds / 60))} ${copy.minute}`;
  const budget = todoTimeBudgetView(session, session.effectiveFocusSeconds);
  const overtimeSeconds = Math.round(budget?.overtimeSeconds ?? 0);
  const overtime = overtimeSeconds ? ` · ${copy.overtime} ${journalDuration(overtimeSeconds, language)}` : "";
  return `**${when}** ${copy.focus} · ${subject} · ${minutes}${overtime}${note ? ` · ${note}` : ""}`;
}

/** New sessions snapshot the mode; historical entries retain their original format. */
export function renderFocusJournalEntry(session: FocusSession, language = uiLanguage()): string {
  if (session.journalMode === "off") return "";
  const copy = journalCopy[language];
  const summary = renderFocusJournalLine(session, language);
  const interruptions = (session.interruptions ?? []).filter(p => p.end > p.start);
  const detailed = session.journalMode === "detailed";
  if (session.journalMode === undefined || (!interruptions.length && !detailed)) return summary;
  const duration = (seconds: number) => journalDuration(seconds, language);
  const total = interruptions.reduce((n, p) => n + (p.end - p.start) / 1000, 0);
  if (session.journalMode === "simple") return total ? `${summary} · ${copy.interruptions} ${duration(total)}` : summary;

  const subject = journalText(session.subject);
  const date = formatDate(new Date(session.startedAt));
  const lines: { at: number; line: string }[] = [];
  const add = (at: number, end: number, label: string, detail = "") => {
    if (end <= at) return;
    const day = formatDate(new Date(at));
    const stamp = (day === date ? "" : day + " ") + formatTime(new Date(at));
    lines.push({ at, line: `**${stamp}** ${label} · ${subject} · ${duration((end - at) / 1000)}${detail}` });
  };
  for (const segment of session.segments) {
    if (segment.kind !== "focus" && !detailed) continue;
    const label = segment.kind === "focus" ? copy.focus : copy.rest;
    let cursor = segment.startedAt;
    for (const pause of unionFocusPauses(segment.pauses, segment.startedAt, segment.endedAt)) {
      add(cursor, Math.min(segment.endedAt, pause.start), label);
      cursor = Math.max(cursor, pause.end);
      if (detailed) {
        let manual = pause.start;
        for (const hold of unionFocusPauses(interruptions, pause.start, pause.end)) {
          add(manual, hold.start, copy.paused);
          manual = Math.max(manual, hold.end);
        }
        add(manual, pause.end, copy.paused);
      }
    }
    add(cursor, segment.endedAt, label);
  }
  for (const pause of interruptions) {
    const label = pause.reason === "unknown" ? copy.unknown : copy.interrupted;
    add(pause.start, pause.end, label, detailed && pause.reason === "disallowed" ? ` · ${copy.outside}` : "");
  }
  const ordered = lines.sort((a, b) => a.at - b.at).map(x => x.line);
  if (!ordered.length) return summary;
  if (detailed) ordered.push(`${copy.total} · ${duration(session.effectiveFocusSeconds)} · ${copy.interruptions} ${duration(total)}`);
  const note = journalText(session.note);
  if (note) ordered.push(`${copy.note} · ${note}`);
  const overtime = todoTimeBudgetView(session, session.effectiveFocusSeconds)?.overtimeSeconds;
  if (overtime) ordered.push(`${copy.overtime} · ${duration(overtime)}`);
  return ordered.join("  \n");
}

/** Durable projection identity; no session IDs are written into user Markdown. */
export class DiaryFocusJournal implements FocusJournal {
  private app: App;
  private settings: SmartHomepageSettings;
  constructor(app: App, settings: SmartHomepageSettings) { this.app = app; this.settings = settings; }

  private recordPath(id: string): string { return `${ROOT}/${encodeURIComponent(id)}.json`; }
  private diaryPath(time: number): string { return normalizePath(diaryDatePath(this.settings.diaryFolder, formatDate(new Date(time)))); }
  private async read<T>(path: string): Promise<T | null> {
    const adapter = this.app.vault.adapter;
    return await adapter.exists(path) ? JSON.parse(await adapter.read(path)) as T : null;
  }
  private async write(path: string, data: unknown): Promise<void> {
    const adapter = this.app.vault.adapter;
    for (const dir of [".smart-workspace", FOCUS_ROOT, ROOT, `${ROOT}/legacy-backups`]) {
      if (!await adapter.exists(dir)) await adapter.mkdir(dir);
    }
    await adapter.write(path, JSON.stringify(data, null, 2));
  }
  private async record(id: string): Promise<RecordData> {
    const data = await this.read<RecordData>(this.recordPath(id));
    if (data && data.schemaVersion !== 1) throw new Error("专注投影元数据格式异常，请保留文件并检查。");
    return data ?? { schemaVersion: 1 };
  }
  private async apply(file: TFile, before: string, after: string): Promise<void> {
    await this.app.vault.process(file, current => {
      if (current === after) return current;
      if (current !== before) throw new Error("日记已同时修改；专注投影待重试，原文已保留。");
      return after;
    });
  }

  private async removeProjection(id: string, record: RecordData, kind: Kind): Promise<void> {
    const projection = record[kind];
    if (!projection || projection.removed) return;
    const file = this.app.vault.getAbstractFileByPath(projection.filePath);
    if (!(file instanceof TFile)) return;
    if (projection.removal) {
      await this.apply(file, projection.removal.before, projection.removal.after);
      projection.removed = true; delete projection.removal; delete projection.pending;
      await this.write(this.recordPath(id), record);
      return;
    }
    const before = await this.app.vault.read(file);
    if (projection.pending && before === projection.pending.before) {
      projection.removed = true; delete projection.pending;
      await this.write(this.recordPath(id), record);
      return;
    }
    const parts = before.match(/[^\r\n]*(?:\r\n|\n|$)/g) ?? [];
    const expected = projection.renderedLine.split(/\r?\n/);
    const matches = parts.flatMap((_,i)=>expected.every((line,j)=>parts[i+j]?.replace(/\r?\n$/, "")===line)?[i]:[]);
    if(matches.length!==1)return;
    const index=matches[0];
    parts.splice(index, expected.length);
    // Only remove paragraph separators created by this projection. Legacy lines
    // have no separator ownership and retain their existing cleanup behavior.
    if (projection.paragraph?.trailingBlank && parts[index]?.replace(/\r?\n$/, "") === "") parts.splice(index, 1);
    if (projection.paragraph?.leadingBlank && parts[index - 1]?.replace(/\r?\n$/, "") === "") parts.splice(index - 1, 1);
    projection.removal = { before, after: parts.join("") };
    await this.write(this.recordPath(id), record);
    await this.apply(file, before, projection.removal.after);
    projection.removed = true; delete projection.removal; delete projection.pending;
    await this.write(this.recordPath(id), record);
  }

  async project(session: FocusSession): Promise<FocusSession["journal"]> {
    const journal = { ...session.journal };
    // Starting Focus is no longer a visible diary event. The flag remains only
    // for backward-compatible durable retry semantics.
    journal.startLogged = true;
    if (session.endedAt === null) { delete journal.cleanupPending; return journal; }

    const record = await this.record(session.id);
    // Upgrade path for a Focus that began on <=0.21.2.
    if (record.start && !record.start.removed) await this.removeProjection(session.id, record, "start");

    if (session.journalMode === "off") { journal.endLogged = true; delete journal.cleanupPending; return journal; }
    const language = uiLanguage();
    const renderedLine = renderFocusJournalEntry(session, language);
    let projection = record.end;
    // A retry after a language change must reuse the original Markdown and its write snapshot.
    const existingFormats = [renderedLine, renderFocusJournalEntry(session, language === "en" ? "zh-CN" : "en")];
    if (projection && !existingFormats.some(line => projection?.renderedLine === line ||
        projection?.renderedLine === line.replace(/^\*\*(\d{1,2}:\d{2})\*\*/, "$1"))) {
      await this.removeProjection(session.id, record, "end");
      delete record.end;
      await this.write(this.recordPath(session.id), record);
      projection = undefined;
    }
    if (!projection) {
      const time = session.startedAt;
      const existing = this.app.vault.getAbstractFileByPath(this.diaryPath(time));
      const file = existing instanceof TFile ? existing : await ensureDiaryForDate(this.app, this.settings, formatDate(new Date(time)));
      const before = await this.app.vault.read(file);
      const heading = this.settings.flashnoteHeadings[0] ?? "# 3 浮记";
      const section = findHeadingSection(before, heading);
      const leadingBlank = !section || Boolean(before.split(/\r?\n/)[section.endLine - 1]?.trim());
      let after = appendFlashnoteParagraph(before, heading, renderedLine);
      if (before.includes("\r\n")) after = after.replace(/\r?\n/g, "\r\n");
      projection = record.end = {
        filePath: file.path, renderedLine, writtenAt: time,
        paragraph: { leadingBlank, trailingBlank: Boolean(section) }, pending: { before, after }
      };
      await this.write(this.recordPath(session.id), record);
    }
    if (projection.pending) {
      const file = this.app.vault.getAbstractFileByPath(projection.filePath);
      if (!(file instanceof TFile)) throw new Error("专注投影目标日记不存在，未重新创建。");
      await this.apply(file, projection.pending.before, projection.pending.after);
      delete projection.pending;
      await this.write(this.recordPath(session.id), record);
    }
    journal.endLogged = true;
    delete journal.cleanupPending;
    return journal;
  }

  async remove(session: FocusSession): Promise<void> {
    const record = await this.record(session.id);
    for (const kind of ["start", "end"] as const) await this.removeProjection(session.id, record, kind);
  }

  /** Only known diary dates; backups and line identities are durable before cleanup. */
  async migrateLegacy(sessions: FocusSession[]): Promise<void> {
    const paths = new Set(sessions.flatMap(s => [s.startedAt, s.endedAt].filter((n): n is number => n !== null).map(n => this.diaryPath(n))));
    for (const path of paths) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) continue;
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(path))), n => n.toString(16).padStart(2, "0")).join("");
      let backupPath = `${ROOT}/legacy-backups/${digest}.json`;
      let migration = await this.read<Migration>(backupPath);
      // Sync or an older client can reintroduce markers after a successful pass.
      // Retain every original backup and resume any unfinished revision first.
      let revision = 0;
      while (migration?.done) {
        backupPath = `${ROOT}/legacy-backups/${digest}-${++revision}.json`;
        migration = await this.read<Migration>(backupPath);
      }
      if (!migration) {
        const before = await this.app.vault.read(file);
        const after = stripLegacyFocusMarkers(before);
        if (after === before) continue;
        const projections = before.split(/\r?\n/).flatMap(line => [...line.matchAll(markers())].map(match => ({ id: match[1], kind: match[2] as Kind, line: stripLegacyFocusMarkers(line) })));
        migration = { schemaVersion: 1, filePath: path, before, after, projections };
        await this.write(backupPath, migration);
      }
      await this.apply(file, migration.before, migration.after);
      for (const item of migration.projections) {
        const record = await this.record(item.id);
        if (!record[item.kind]) {
          record[item.kind] = { filePath: path, renderedLine: item.line, writtenAt: Date.now() };
          await this.write(this.recordPath(item.id), record);
        }
      }
      migration.done = true;
      await this.write(backupPath, migration);
    }
  }
}

