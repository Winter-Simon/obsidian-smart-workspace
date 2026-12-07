import { TFile, normalizePath, type App } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import type { FocusSource } from "../focus/types";
import type { TodayTodo } from "./todo-types";
import { readTodosForDate, parseTodayTodos } from "./diary";
import { legacyDailyTodoFenceEnabled } from "./daily-todo-fence";

/**
 * Resolve a Focus Todo using the canonical owner behind its stable ID.
 * Dated tasks may exist only in DailySidecar; their file is a virtual locator.
 * Never create a Diary, migrate data, or look for a similar title on failure.
 */
export async function resolveFocusTodo(
  app: App,
  settings: Pick<SmartHomepageSettings, "diaryFolder" | "todoHeading" | "calendarInboxPath">,
  source: Pick<FocusSource, "todoId" | "todoPath">
): Promise<TodayTodo | null> {
  if (legacyDailyTodoFenceEnabled(app.vault.adapter)) return null;
  if (!source.todoId || !source.todoPath) return null;
  const path = normalizePath(source.todoPath);
  const diaryFolder = normalizePath(settings.diaryFolder).replace(/\/$/, "");
  const prefix = diaryFolder + "/";
  const tail = path.startsWith(prefix) ? path.slice(prefix.length) : "";
  const date = /^(\d{4}-\d{2}-\d{2})\.md$/.exec(tail)?.[1];

  let candidates: TodayTodo[];
  if (date) {
    // Includes DailySidecar-only tasks even when no physical Diary exists.
    // Historical project projections are not editable date-bound Todos.
    candidates = (await readTodosForDate(app, settings as SmartHomepageSettings, date))
      .filter(todo => todo.source !== "project");
  } else if (path === normalizePath(settings.calendarInboxPath)) {
    const file = app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return null;
    candidates = parseTodayTodos(await app.vault.read(file), "# 待办箱", file);
  } else {
    // Project Markdown is a separate owner, never guess a task from its title.
    return null;
  }
  if (legacyDailyTodoFenceEnabled(app.vault.adapter)) return null;
  const matches = candidates.filter(todo => todo.stableId === source.todoId);
  if (matches.length > 1) throw new Error("专注关联的任务 ID 出现重复，已停止自动完成。");
  return matches[0] ?? null;
}
