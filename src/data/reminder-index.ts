import type { App, TFile } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { parseTodayTodosCore } from "./todo-parse";
import { listDailySidecarDates, readDailySidecar } from "./daily-sidecar";
import { diaryPathForDailyTodo } from "./daily-todo-store";
import { findHeadingSection } from "../utils/markdown";
import { legacyDailyTodoFenceEnabled } from "./daily-todo-fence";

export interface IndexedTodoReminder {
  key: string;
  text: string;
  description: string;
  reminderAt: string;
  filePath: string;
  line: number;
  reminderDate: Date;
}

interface ReminderFileEntry {
  mtime: number;
  reminders: IndexedTodoReminder[];
}

const indexes = new WeakMap<object, TodoReminderIndex>();

/** Rebuildable legacy index; fenced archives never become active reminder candidates. */
export class TodoReminderIndex {
  private app: App;
  private entries = new Map<string, ReminderFileEntry>();
  private dirtyPaths = new Set<string>();
  private settingsKey = "";
  private initialized = false;

  constructor(app: App) {
    this.app = app;
  }

  invalidate(path: string): void {
    this.dirtyPaths.add(normalizePath(path));
  }

  rename(oldPath: string, newPath: string): void {
    const oldNormalized = normalizePath(oldPath);
    this.entries.delete(oldNormalized);
    this.dirtyPaths.delete(oldNormalized);
    this.dirtyPaths.add(normalizePath(newPath));
  }

  async due(
    settings: Pick<SmartHomepageSettings, "diaryFolder" | "todoHeading">,
    now = new Date()
  ): Promise<IndexedTodoReminder[]> {
    if (legacyDailyTodoFenceEnabled(this.app.vault.adapter)) return [];
    const nextSettingsKey = `${normalizePath(settings.diaryFolder)}\n${settings.todoHeading}`;
    if (!this.initialized || nextSettingsKey !== this.settingsKey) {
      this.entries.clear();
      this.dirtyPaths.clear();
      this.settingsKey = nextSettingsKey;
      this.initialized = true;
      const prefix = `${normalizePath(settings.diaryFolder).replace(/\/$/, "")}/`;
      const files = this.app.vault.getMarkdownFiles()
        .filter((file) => file.path.startsWith(prefix) && /^\d{4}-\d{2}-\d{2}$/.test(file.basename));
      await Promise.all(files.map((file) => this.refreshFile(file, settings.todoHeading)));
    } else if (this.dirtyPaths.size > 0) {
      const dirty = Array.from(this.dirtyPaths);
      this.dirtyPaths.clear();
      await Promise.all(dirty.map(async (path) => {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!isMarkdownFile(file) || !this.isDiaryPath(path, settings.diaryFolder)) {
          this.entries.delete(path);
          return;
        }
        await this.refreshFile(file, settings.todoHeading);
      }));
    }

    const timestamp = now.getTime();
    if (legacyDailyTodoFenceEnabled(this.app.vault.adapter)) return [];
    const dated = await this.dailySidecarReminders(settings);
    if (legacyDailyTodoFenceEnabled(this.app.vault.adapter)) return [];
    const sidecarKeys = new Set(dated.map((item) => item.key));
    return [...Array.from(this.entries.values())
      .flatMap((entry) => entry.reminders)
      .filter((item) => !sidecarKeys.has(item.key)), ...dated]
      .filter((item) => item.reminderDate.getTime() <= timestamp)
      .sort((left, right) => left.reminderDate.getTime() - right.reminderDate.getTime());
  }

  private async dailySidecarReminders(settings: Pick<SmartHomepageSettings, "diaryFolder">): Promise<IndexedTodoReminder[]> {
    const dates = await listDailySidecarDates(this.app);
    const entries = await Promise.all(dates.map(async (date) => {
      const sidecar = await readDailySidecar(this.app, date);
      return (sidecar?.dailyTodos ?? []).flatMap((todo, line) => {
        const reminderDate = parseReminderDate(todo.reminderAt);
        if (todo.completed || !reminderDate) return [];
        return [{
          key: `todo:${todo.id}:${todo.reminderAt}`,
          text: todo.title, description: todo.description, reminderAt: todo.reminderAt,
          filePath: diaryPathForDailyTodo(settings, date), line, reminderDate
        }];
      });
    }));
    return entries.flat();
  }

  private isDiaryPath(path: string, folder: string): boolean {
    return path.startsWith(`${normalizePath(folder).replace(/\/$/, "")}/`);
  }

  private async refreshFile(file: TFile, todoHeading: string): Promise<void> {
    const existing = this.entries.get(file.path);
    if (existing?.mtime === file.stat.mtime) return;
    const content = await this.app.vault.cachedRead(file);
    const reminders = (findHeadingSection(content, todoHeading) ? parseTodayTodosCore(content, todoHeading, file) : []).flatMap((todo) => {
      const reminderDate = parseReminderDate(todo.reminderAt);
      if (todo.completed || !reminderDate) return [];
      return [{
        key: todo.stableId ? `todo:${todo.stableId}:${todo.reminderAt}` : `${file.path}:${todo.line}:${todo.reminderAt}`,
        text: todo.text,
        description: todo.description,
        reminderAt: todo.reminderAt,
        filePath: file.path,
        line: todo.line,
        reminderDate
      }];
    });
    this.entries.set(file.path, { mtime: file.stat.mtime, reminders });
  }
}

export function todoReminderIndexFor(app: App): TodoReminderIndex {
  let index = indexes.get(app as object);
  if (!index) {
    index = new TodoReminderIndex(app);
    indexes.set(app as object, index);
  }
  return index;
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+/g, "/");
}

function isMarkdownFile(value: unknown): value is TFile {
  if (!value || typeof value !== "object") return false;
  const file = value as Partial<TFile>;
  return typeof file.path === "string" && typeof file.basename === "string" && file.extension === "md";
}

function parseReminderDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]));
  return Number.isNaN(date.getTime()) ? null : date;
}
