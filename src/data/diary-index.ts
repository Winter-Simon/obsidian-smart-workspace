import type { App, TFile } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { parseTodayTodosCore } from "./todo-parse";
import { readDailyTodoInstances } from "./daily-todo-store";
import { findHeadingSection } from "../utils/markdown";
import type { TodayTodo } from "./todo-types";
import { legacyTodoRetiredForActiveView } from "./daily-todo-fence";

interface CachedDiary {
  mtime: number;
  heading: string;
  todos: TodayTodo[];
  content: string;
}

const indexes = new WeakMap<object, DiaryIndex>();

export class DiaryIndex {
  private cache = new Map<string, CachedDiary>();
  private app: App;
  constructor(app: App) { this.app = app; }

  invalidate(path: string): void { this.cache.delete(path.replace(/\\/g, "/")); }
  rename(oldPath: string, newPath: string): void { this.invalidate(oldPath); this.invalidate(newPath); }

  /** Active projections never reuse cached historical Todo members. */
  async activeEntries(settings: Pick<SmartHomepageSettings, "diaryFolder" | "todoHeading">): Promise<Array<{ file: TFile; todos: TodayTodo[]; content: string }>> {
    const entries = await this.entries(settings);
    return legacyTodoRetiredForActiveView(this.app.vault.adapter)
      ? entries.map(entry => ({ ...entry, todos: [] }))
      : entries;
  }

  async entries(settings: Pick<SmartHomepageSettings, "diaryFolder" | "todoHeading">): Promise<Array<{ file: TFile; todos: TodayTodo[]; content: string }>> {
    const prefix = `${settings.diaryFolder.replace(/\/$/, "")}/`;
    const files = this.app.vault.getMarkdownFiles().filter((file) => file.path.startsWith(prefix) && /^\d{4}-\d{2}-\d{2}$/.test(file.basename));
    const active = new Set(files.map((file) => file.path));
    for (const path of this.cache.keys()) if (!active.has(path)) this.cache.delete(path);
    const result: Array<{ file: TFile; todos: TodayTodo[]; content: string }> = [];
    for (const file of files) {
      let cached = this.cache.get(file.path);
      if (!cached || cached.mtime !== file.stat.mtime || cached.heading !== settings.todoHeading) {
        const content = await this.app.vault.cachedRead(file);
        cached = { mtime: file.stat.mtime, heading: settings.todoHeading, todos: findHeadingSection(content, settings.todoHeading) ? parseTodayTodosCore(content, settings.todoHeading, file) : [], content };
        this.cache.set(file.path, cached);
      }
      const daily = await readDailyTodoInstances(this.app, settings, file.basename);
      const owned = new Set(daily.map((todo) => todo.stableId));
      result.push({ file, todos: [...daily, ...cached.todos.filter((todo) => todo.source === "project" || !owned.has(todo.stableId))], content: cached.content });
    }
    return result;
  }
}

export function diaryIndexFor(app: App): DiaryIndex {
  let index = indexes.get(app as object);
  if (!index) { index = new DiaryIndex(app); indexes.set(app as object, index); }
  return index;
}
