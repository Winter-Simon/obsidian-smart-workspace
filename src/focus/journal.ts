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

export function renderFocusJournalLine(session: FocusSession): string {
  const human = (value: string) => value.replace(/<!--[\s\S]*?-->/g, "")
    .replace(/[\r\n]+/g, " ").trim();
  const subject = human(session.subject);
  const note = human(session.note);
  const when = formatTime(new Date(session.startedAt));
  const minutes = `${Math.max(1, Math.round(session.effectiveFocusSeconds / 60))} 分钟`;
  const budget = todoTimeBudgetView(session, session.effectiveFocusSeconds);
  const overtimeSeconds = Math.round(budget?.overtimeSeconds ?? 0);
  const overtimeText = [Math.floor(overtimeSeconds / 60) ? `${Math.floor(overtimeSeconds / 60)} 分钟` : "", overtimeSeconds % 60 ? `${overtimeSeconds % 60} 秒` : ""].filter(Boolean).join(" ");
  const overtime = overtimeText ? ` · 待办累计超时 ${overtimeText}` : "";
  return `**${when}** 专注 · ${subject} · ${minutes}${overtime}${note ? ` · ${note}` : ""}`;
}

/** New sessions snapshot the mode; historical entries retain their original format. */
export function renderFocusJournalEntry(session: FocusSession): string {
  if (session.journalMode === "off") return "";
  const summary = renderFocusJournalLine(session);
  const interruptions = (session.interruptions ?? []).filter(p => p.end > p.start);
  if (session.journalMode === undefined || !interruptions.length && session.journalMode !== "detailed") return summary;
  const duration = (seconds: number) => {
    const whole = Math.max(0, Math.round(seconds));
    return [Math.floor(whole/60) ? Math.floor(whole/60)+" 分钟" : "",whole%60 ? whole%60+" 秒" : ""].filter(Boolean).join(" ") || "0 秒";
  };
  const total = interruptions.reduce((n,p)=>n+(p.end-p.start)/1000,0);
  if(session.journalMode === "simple")return summary+(total?" · 中断 "+duration(total):"");
  const subject = session.subject.replace(/<!--[\s\S]*?-->/g,"").replace(/[\r\n]+/g," ").trim();
  const lines:{at:number;line:string}[]=[];
  const add=(at:number,end:number,label:string,detail="")=>{
    if(end<=at)return;
    const date = formatDate(new Date(at));
    const stamp = (date === formatDate(new Date(session.startedAt)) ? "" : date + " ") + formatTime(new Date(at));
    lines.push({at,line:"**"+stamp+"** "+label+" · "+subject+" · "+duration((end-at)/1000)+detail});
  };
  for(const segment of session.segments){
    if(segment.kind!=="focus" && session.journalMode!=="detailed")continue;
    const label = segment.kind === "focus" ? "专注" : "休息";
    let cursor=segment.startedAt;
    for(const p of unionFocusPauses(segment.pauses, segment.startedAt, segment.endedAt)){
      add(cursor,Math.min(segment.endedAt,p.start),label);
      cursor=Math.max(cursor,p.end);
      if(session.journalMode==="detailed"){
        let manual = p.start;
        for(const hold of unionFocusPauses(interruptions, p.start, p.end)){
          add(manual,hold.start,"暂停");
          manual=Math.max(manual,hold.end);
        }
        add(manual,p.end,"暂停");
      }
    }
    add(cursor,segment.endedAt,label);
  }
  for(const p of interruptions)add(p.start,p.end,p.reason==="unknown"?"追踪状态未知":"专注中断",session.journalMode==="detailed"&&p.reason==="disallowed"?" · 离开允许范围":"");
  const ordered=lines.sort((a,b)=>a.at-b.at).map(x=>x.line);
  if(!ordered.length)return summary;
  if(session.journalMode==="detailed")ordered.push("累计有效专注 · "+duration(session.effectiveFocusSeconds)+" · 中断 "+duration(total));
  const note=session.note.replace(/<!--[\s\S]*?-->/g,"").replace(/[\r\n]+/g," ").trim();
  if(note)ordered.push("备注 · "+note);
  const overtime=todoTimeBudgetView(session,session.effectiveFocusSeconds)?.overtimeSeconds;
  if(overtime)ordered.push("待办累计超时 · "+duration(overtime));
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

    const renderedLine = renderFocusJournalEntry(session);
    if (session.journalMode === "off") { journal.endLogged = true; delete journal.cleanupPending; return journal; }
    let projection = record.end;
    // An already-written legacy timestamp remains valid; do not retroactively
    // reformat historical entries when an old session is projected again.
    const legacyLine = renderedLine.replace(/^\*\*(\d{1,2}:\d{2})\*\*/, "$1");
    if (projection && projection.renderedLine !== renderedLine && projection.renderedLine !== legacyLine) {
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

