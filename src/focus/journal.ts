import { TFile, normalizePath, type App } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { ensureDiaryForDate } from "../data/diary";
import { formatDate, formatTime } from "../utils/date";
import { appendUnderHeading } from "../utils/markdown";
import type { FocusJournal } from "./controller";
import type { FocusSession } from "./types";
import { FOCUS_ROOT } from "./store";

type Kind = "start" | "end";
interface Projection {
  filePath: string;
  renderedLine: string;
  writtenAt: number;
  removed?: boolean;
  pending?: { before: string; after: string };
  removal?: { before: string; after: string };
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
  return `${when} 专注 · ${subject} · ${minutes}${note ? ` · ${note}` : ""}`;
}

/** Durable projection identity; no session IDs are written into user Markdown. */
export class DiaryFocusJournal implements FocusJournal {
  private app: App;
  private settings: SmartHomepageSettings;
  constructor(app: App, settings: SmartHomepageSettings) { this.app = app; this.settings = settings; }

  private recordPath(id: string): string { return `${ROOT}/${encodeURIComponent(id)}.json`; }
  private diaryPath(time: number): string { return normalizePath(`${this.settings.diaryFolder}/${formatDate(new Date(time))}.md`); }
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
    if (before.split(/\r?\n/).filter(line => line === projection.renderedLine).length !== 1) return;
    const parts = before.match(/[^\r\n]*(?:\r\n|\n|$)/g) ?? [];
    const index = parts.findIndex(line => line.replace(/\r?\n$/, "") === projection.renderedLine);
    if (index < 0) return;
    parts.splice(index, 1);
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

    const renderedLine = renderFocusJournalLine(session);
    let projection = record.end;
    if (projection && projection.renderedLine !== renderedLine) {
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
      let after = appendUnderHeading(before, this.settings.flashnoteHeadings[0] ?? "# 3 浮记", renderedLine);
      if (before.includes("\r\n")) after = after.replace(/\r?\n/g, "\r\n");
      projection = record.end = { filePath: file.path, renderedLine, writtenAt: time, pending: { before, after } };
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

