import { normalizePath, type App } from 'obsidian';
import type { SmartHomepageSettings } from '../settings';
import type { FocusSession } from '../focus/types';
import type { NativeCheckpointSettlement } from '../focus/desktop-checkpoint';
import type { TodayTodo } from './todo-types';
import { loadProjects } from './projects';
import { updateProjectTaskContent } from './project-task-store';
import { appendFocusNextAction } from './project-tasks';
import { resolveFocusTodo } from './focus-todo-owner';
import { readDailySidecar } from './daily-sidecar';
import { setCalendarTodoCompletion } from './calendar-mutation';
import { setTodayTodoCompleted } from './diary';
import { assertLegacyTodoWriteAllowed, legacyDailyTodoFenceEnabled } from './daily-todo-fence';

/** App callbacks only; FocusController remains the session owner. */
export interface FocusSettlementHost {
  isTodoLocked(todo: TodayTodo): Promise<boolean>;
  beginManagedWrite(path: string): void;
  invalidateCalendarData(path: string): void;
  refresh(): Promise<void>;
}

/** Apply Todo effects only after FocusController has saved the authored outcome. */
export async function settleFocusTodoEffects(app: App, settings: SmartHomepageSettings, session: FocusSession, settlement: NativeCheckpointSettlement, host: FocusSettlementHost): Promise<void> {
  // The V1 workspace borrows the legacy Focus engine, not its Todo writer.
  // Keep the Focus archive, but never route settlement into legacy Diary or
  // Project Markdown; V1 completion remains owned by the V1 Todo store.
  if (session.source.owner === "workspace-v1") {
    if (settlement.completeTodo) throw new Error("新版待办的完成状态必须由 V1 工作台处理；本次专注不会改写旧版待办。");
    return;
  }
  if (settlement.completeTodo) assertLegacyTodoWriteAllowed(app.vault.adapter);
  const nextStep = settlement.nextStep.replace(/[\r\n]+/g, ' ').trim();
  // The authored next step already belongs to the saved Focus outcome. Do not
  // turn it into a legacy checkbox when that Todo writer has been retired.
  if (nextStep && session.source.projectId && !legacyDailyTodoFenceEnabled(app.vault.adapter)) {
    const projects = await loadProjects(app, settings);
    const project = projects.find(item => item.stableId === session.source.projectId);
    if (project && !legacyDailyTodoFenceEnabled(app.vault.adapter)) await updateProjectTaskContent(app, project.taskPath, content => appendFocusNextAction(content, nextStep, session.id).content);
  }
  if (settlement.completeTodo) {
    assertLegacyTodoWriteAllowed(app.vault.adapter);
    if (session.source.kind !== 'todo') throw new Error('本次专注未关联可完成的待办。');
    const current = await resolveFocusTodo(app, settings, session.source);
    if (!current) throw new Error('未找到专注关联的原始待办；未擅自完成其他任务。');
    if (!current.completed) {
      if (await host.isTodoLocked(current) || (current.storage === 'daily-sidecar' && Boolean((await readDailySidecar(app, current.file.basename))?.closeSnapshot)))
        throw new Error('待办所在日期已收卷，不能通过专注结束改写。');
      host.beginManagedWrite(current.file.path);
      if (current.file.path === normalizePath(settings.calendarInboxPath)) await setCalendarTodoCompletion(app, settings, current, true);
      else await setTodayTodoCompleted(app, settings, current, true);
      host.invalidateCalendarData(current.file.path);
    }
  }
  if (nextStep || settlement.completeTodo) await host.refresh();
}
