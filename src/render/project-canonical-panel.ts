import { createDetachedEl } from "../ui/create-detached-el";
import { setIcon } from 'obsidian';
import { createTodayTaskCardElements, bindTodayTaskCardBehavior } from './today-card-elements';
import { createTodayInspectorSection, createTodayInspectorChildRow, bindTodayInspectorChildRowBehavior } from './today-inspector-elements';
import { createInspectorDescriptionDraftSession, type InspectorDescriptionDraftSession } from './today-inspector-drafts';
import { mountTaskEstimatePicker } from './today-estimate-picker';
import { mountTodoWorkspace, type TodoWorkspaceViewOptions } from './todo-workspace';
import { ProjectWorkspaceActions, type ProjectCanonicalPort, type ProjectTransferIntent } from '../todo/project-workspace';
import type { Todo, TodoChild } from '../todo/model';
import type { MetricDefinition, MetricObservation } from '../todo/metric-evaluator';
import type { NewTodo } from '../todo/model';
import type { TodoWorkspacePresenter } from './todo-workspace-presenter';

// Preserve unconfirmed Project description drafts and acknowledged undo intents
// while the same canonical Presenter is remounted across workspace routes.
interface ProjectPanelSession {
  drafts: InspectorDescriptionDraftSession;
  transferUndo: { token: ProjectTransferIntent; todoId: string } | null;
  childUndo: { rootId: string; targetId: string; removedBy: string } | null;
}
const projectPanelSessions = new WeakMap<TodoWorkspacePresenter, ProjectPanelSession>();
export function hasProjectDescriptionDrafts(ui: TodoWorkspacePresenter): boolean {
  let pending = false;
  projectPanelSessions.get(ui)?.drafts.visitUnconfirmed(() => { pending = true; });
  return pending;
}
export function flushProjectDescriptionDrafts(ui: TodoWorkspacePresenter): Promise<void> {
  return projectPanelSessions.get(ui)?.drafts.flush() ?? Promise.resolve();
}

export interface CanonicalProjectCard {
  id: string;
  name: string;
  icon?: string;
  tone?: string;
}
export interface ProjectCanonicalPanel {
  revealTask?(id: string): boolean;
  revealTasks?(ids: readonly string[]): boolean;
  update(todos: readonly Todo[], projects: readonly CanonicalProjectCard[]): void;
  dispose(): void;
}
export type ProjectExecutionFocusOptions = Pick<TodoWorkspaceViewOptions,
  'projects' | 'noteActions' | 'onFocus' | 'confirmedTodoFocus' | 'confirmedFocusSessions' | 'confirmedFocusHistory' | 'retryFocusHistory' | 'subscribeFocusHistory' | 'subscribeFocusTimer' | 'smartFocusSettings'> & { onFocusProject?: (projectId: string, metricId?: string) => void };

// SW-013: a Project execution page keeps its unconfirmed description drafts and
// its acknowledged transfer-undo token on the shared Presenter across remounts,
// exactly like the Today workspace that owns the drafts.
interface ProjectExecutionSession {
  drafts: NonNullable<TodoWorkspaceViewOptions['initialDrafts']>;
  transferUndo: { token: ProjectTransferIntent; todoId: string; targetProjectId: string } | null;
}
const projectExecutionSessions = new WeakMap<TodoWorkspacePresenter, ProjectExecutionSession>();

/**
 * SW-013 Project execution surface: mount the *real* Today workbench, scoped to
 * one canonical Project. It renders the same TaskCards, the same Inspector, the
 * same capture and the same commands from the same Presenter/Store. This module
 * only supplies the Project identity plus the Project-port commands the scope
 * needs (project-wide order, atomic transfer + undo); it creates no card form,
 * no Inspector, no selection store and no second Todo fact.
 */
export function mountProjectExecutionSurface(
  host: HTMLElement, ui: TodoWorkspacePresenter, report: (message: string) => void, projectId: string,
  focus: ProjectExecutionFocusOptions = {},
): ProjectCanonicalPanel {
  const doc = host.ownerDocument;
  let mounted: ReturnType<typeof mountTodoWorkspace> | null = null;
  let undoBar: HTMLElement | null = null;
  let projects: readonly CanonicalProjectCard[] = [];
  let disposed = false, commandSequence = 0;
  const session = (() => {
    const existing = projectExecutionSessions.get(ui);
    if (existing) return existing;
    const created: ProjectExecutionSession = { drafts: [], transferUndo: null };
    projectExecutionSessions.set(ui, created);
    return created;
  })();
  const newCommandId = (): string =>
    doc.defaultView?.crypto?.randomUUID?.() ?? `project-execution-${Date.now()}-${++commandSequence}`;
  const nameOf = (id: string): string => projects.find(item => item.id === id)?.name ?? id;
  // A Project-scoped surface owns its Project commands through the canonical
  // port. Without that port the shared workbench keeps Today's own semantics.
  const port = ui.runtime.projectPort?.();
  const actions = port ? new ProjectWorkspaceActions(port) : null;
  const renderUndoBar = (): void => {
    const pending = session.transferUndo;
    if (!pending) { undoBar?.remove(); undoBar = null; return; }
    if (!undoBar) {
      undoBar = createDetachedEl(doc, 'div');
      undoBar.className = 'sws-project-execution-undo';
      undoBar.setAttribute('role', 'status');
    }
    host.insertBefore(undoBar, host.firstChild);
    undoBar.replaceChildren();
    const text = createDetachedEl(doc, 'span');
    text.className = 'sws-project-execution-undo-text';
    text.textContent = `已移至「${nameOf(pending.targetProjectId)}」。`;
    const button = createDetachedEl(doc, 'button');
    button.type = 'button'; button.textContent = '撤销跨项目转移'; button.setAttribute('aria-label', '撤销跨项目转移');
    button.addEventListener('click', () => {
      const current = session.transferUndo;
      button.disabled = true;
      void (async () => {
        const owner = ui.runtime.projectPort?.();
        if (!current || !owner) throw Error('项目命令通道不可用');
        const result = await new ProjectWorkspaceActions(owner).undoTransfer(newCommandId(), current.token, current.todoId);
        session.transferUndo = null;
        renderUndoBar();
        report(result.notice ?? '已撤销跨项目转移。');
      })().catch(error => {
        button.disabled = false;
        report(`撤销跨项目转移失败：${error instanceof Error ? error.message : String(error)}`);
      });
    });
    undoBar.append(text, button);
  };
  const scopeCommands = (() => {
    if (!port || !actions) return null;
    return {
      /** Complete canonical Project order (scheduled + unscheduled + completed). */
      reorder: async (base: readonly string[], next: readonly string[]): Promise<void> => {
        const observed = await port.readOrder(projectId);
        if (!observed.verified) throw Error('项目顺序未验证，已保留原有顺序');
        await actions.reorder(newCommandId(), projectId,
          { ids: [...base], revision: [...observed.revision], verified: true }, [...next]);
      },
      /** Atomic Project create: front placement AND the Project-order causal head. */
      create: async (title: string, todoId: string, commandId: string): Promise<void> => {
        try {
          await actions.create(commandId,
            { name: nameOf(projectId), stableId: projectId, hasPersistentId: true }, todoId, title);
        } catch (error) {
          report(`项目内新建任务未完成：${error instanceof Error ? error.message : String(error)}`);
          throw error;
        }
      },
      createQuantity: async (input: NewTodo, definition: MetricDefinition, openingObservation: MetricObservation): Promise<void> => {
        try {
          await actions.create(newCommandId(),
            { name: nameOf(projectId), stableId: projectId, hasPersistentId: true }, input.todoId, input.title,
            { definition, openingObservation });
        } catch (error) {
          report(`项目数量待办未完成：${error instanceof Error ? error.message : String(error)}`);
          throw error;
        }
      },
      /** Atomic Project transfer keeps the intent token that undo requires. */
      assignProject: async (todoId: string, targetProjectId: string | null): Promise<void> => {
        if (targetProjectId === null) {
          await ui.send({ kind: 'patch', todoId, patch: { projectId: null } });
          return;
        }
        const todo = ui.runtime.query.get(todoId);
        if (!todo || todo.projectId === targetProjectId) return;
        try {
          const token = await actions.transfer(newCommandId(), todoId, targetProjectId);
          session.transferUndo = { token, todoId, targetProjectId };
          renderUndoBar();
          report(`已移至「${nameOf(targetProjectId)}」。可使用「撤销跨项目转移」恢复。`);
        } catch (error) {
          report(`跨项目转移未完成：${error instanceof Error ? error.message : String(error)}`);
          throw error;
        }
      },
    };
  })();
  const mount = (): ReturnType<typeof mountTodoWorkspace> => {
    host.classList.add('sws-p3-project-execution');
    host.dataset.projectId = projectId;
    return mountTodoWorkspace(host, ui.runtime, {
      ...focus,
      presenter: ui,
      preferenceKey: `project-execution:${projectId}`,
      projects,
      inheritedShell: true,
      initialDrafts: session.drafts,
      projectScope: {
        projectId,
        name: projects.find(item => item.id === projectId)?.name,
        ...(scopeCommands ?? {}),
        report: message => report(message),
      },
    });
  };
  return {
    revealTask: id => mounted?.revealTodo(id) ?? false,
    revealTasks: ids => mounted?.revealProjectTodos(ids) ?? false,
    update(_todos, nextProjects) {
      if (disposed) return;
      projects = nextProjects;
      // The first update carries the Project names the shared Inspector picker
      // needs. The workbench then renders itself from the same Presenter.
      if (!mounted) { mounted = mount(); renderUndoBar(); }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      const current = mounted; mounted = null;
      if (!current) { host.replaceChildren(); return; }
      const drafts = current.snapshotDrafts();
      if (drafts.length) session.drafts = drafts;
      // Commit the shared draft session before releasing it. A rejected flush
      // keeps the snapshot above, so the next mount can still retry it.
      void current.flush()
        .then(() => { if (session.drafts === drafts) session.drafts = current.snapshotDrafts(); })
        .catch(error => report(error instanceof Error ? error.message : String(error)))
        .finally(() => current.dispose());
    },
  };
}

/** SW-003 Project-only DOM adapter. The TaskCard and child-row elements come
 * directly from SW-004, while every fact is queried and committed through the
 * injected single canonical Runtime/Presenter. No Markdown Project writer.
 * A single Project no longer mounts this multi-project overview: it mounts the
 * shared Today workbench above, so the real execution page has one Inspector. */
export function mountCanonicalProjectPanel(
  host: HTMLElement, ui: TodoWorkspacePresenter, report: (message: string) => void,
  onlyProjectId: string | null = null,
  focus: ProjectExecutionFocusOptions = {},
): ProjectCanonicalPanel {
  // Test a widened copy so the multi-project overview body keeps its own
  // `string | null` scope parameter (unreachable here) without TS narrowing it.
  const executionProjectId: string | null = onlyProjectId;
  if (executionProjectId !== null) return mountProjectExecutionSurface(host, ui, report, executionProjectId, focus);
  const source = ui.runtime.projectPort?.();
  if (!source) throw Error('Project canonical owner is unavailable');
  const owner: ProjectCanonicalPort = source;
  const actions = new ProjectWorkspaceActions(owner);
  const doc = host.ownerDocument;
  let revision = 0, disposed = false, dragging: string | null = null;
  const cleaners: Array<() => void> = [];
  const existingSession = projectPanelSessions.get(ui);
  const session: ProjectPanelSession = existingSession ?? {
    drafts: createInspectorDescriptionDraftSession({
      confirmed: id => ui.runtime.query.get(id)?.description ?? null,
      revision: id => ui.runtime.revision(id),
      write: (id, value, heads) => ui.send({ kind: 'patch', todoId: id, patch: { description: value } }, [...heads]),
      failed: id => {
        const entry = ui.failures?.find(({ command }) => command.request.kind === 'patch' &&
          command.request.todoId === id && typeof command.request.patch.description === 'string');
        if (!entry || entry.command.request.kind !== 'patch') return null;
        return { commandId: entry.command.commandId, value: entry.command.request.patch.description! };
      },
      retry: commandId => ui.retry(commandId),
    }),
    transferUndo: null,
    childUndo: null,
  };
  if (!existingSession) projectPanelSessions.set(ui, session);
  const drafts = session.drafts;
  let lastProjects: readonly CanonicalProjectCard[] = [];
  const refresh = (): void => {
    if (disposed) return;
    const ticket = ++revision;
    void paint(ui.tasks(), lastProjects, ticket).catch(failing);
  };
  const html = <K extends keyof HTMLElementTagNameMap>(
    parent: HTMLElement, tag: K, cls: string, text = ''
  ): HTMLElementTagNameMap[K] => {
    const result = createDetachedEl(doc, tag);
    result.className = cls;
    if (text) result.textContent = text;
    parent.append(result);
    return result;
  };
  const button = (parent: HTMLElement, icon: string, label: string, run: () => void): HTMLButtonElement => {
    const element = html(parent, 'button', 'sws-r1-today-inspector-icon');
    element.type = 'button';
    element.setAttribute('aria-label', label);
    element.title = label;
    setIcon(element, icon);
    element.addEventListener('click', run);
    return element;
  };
  const failing = (error: unknown) => report(error instanceof Error ? error.message : String(error));
  const submit = (work: () => Promise<unknown>): void => { void work().catch(failing); };
  const now = (): string => new Date().toISOString();
  const newId = (): string => {
    const cryptoApi = doc.defaultView?.crypto ?? crypto;
    if (typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID();
    const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
  const childrenSection = (host: HTMLElement, root: Todo, parent: TodoChild, depth: number): void => {
    if (depth > 32) return;
    parent.children.forEach((child, index) => {
      const parts = createTodayInspectorChildRow(host, {
        title: child.title, completed: child.completed, depth,
        canEdit: true, canComplete: true, canMove: true, canDelete: true,
        moveUpDisabled: index === 0, moveDownDisabled: index === parent.children.length - 1,
      });
      const behavior = bindTodayInspectorChildRowBehavior(parts, {
        onToggle: () => submit(() => ui.toggle(root.todoId, child.todoId)),
        onMove: direction => {
          const ids = parent.children.map(item => item.todoId);
          const to = index + direction;
          if (to < 0 || to >= ids.length) return;
          ids.splice(to, 0, ids.splice(index, 1)[0]);
          submit(() => ui.send({ kind: 'reorder-children', todoId: root.todoId, parentId: parent.todoId, ids }));
        },
      });
      cleaners.push(() => behavior.dispose());
      parts.titleInput?.addEventListener('change', () => {
        const title = parts.titleInput!.value.trim();
        if (!title || title === child.title) return;
        submit(() => ui.send({ kind: 'edit-child', todoId: root.todoId, targetId: child.todoId, patch: { title } }));
      });
      parts.moveUp.addEventListener('click', () => {
        if (index < 1) return;
        const ids = parent.children.map(item => item.todoId);
        ids.splice(index - 1, 0, ids.splice(index, 1)[0]);
        submit(() => ui.send({ kind: 'reorder-children', todoId: root.todoId, parentId: parent.todoId, ids }));
      });
      parts.moveDown.addEventListener('click', () => {
        if (index >= parent.children.length - 1) return;
        const ids = parent.children.map(item => item.todoId);
        ids.splice(index + 1, 0, ids.splice(index, 1)[0]);
        submit(() => ui.send({ kind: 'reorder-children', todoId: root.todoId, parentId: parent.todoId, ids }));
      });
      parts.remove.addEventListener('click', () => submit(async () => {
        const receipt = await ui.send({ kind: 'remove-child', todoId: root.todoId, targetId: child.todoId, at: now() });
        session.childUndo = { rootId: root.todoId, targetId: child.todoId, removedBy: receipt.eventId };
        report('子任务已删除。可使用撤销恢复原 ID 与位置。');
        refresh();
      }));
      if (child.children.length) childrenSection(host, root, child, depth + 1);
    });
  };
  function renderInspector(parent: HTMLElement, todo: Todo): void {
    const inspector = html(parent, 'aside', 'sws-r1-project-inspector sws-p3-project-inspector');
    inspector.dataset.todoId = todo.todoId;
    const head = html(inspector, 'div', 'sws-r1-today-detail-header');
    html(head, 'strong', '', '任务详情');
    button(head, 'x', '关闭任务详情', () => ui.select(null));
    const currentProjectId = todo.projectId;
    const project = lastProjects.find(item => item.id === currentProjectId);
    if (currentProjectId) {
      const owner = html(inspector, 'div', 'sws-p3-project-inspector-owner');
      const glyph = html(owner, 'span', 'sws-p3-project-icon');
      glyph.dataset.tone = project?.tone ?? 'violet';
      setIcon(glyph, project?.icon ?? 'folder-kanban');
      const selector = html(owner, 'select', 'sws-p3-project-inspector-project-select');
      selector.setAttribute('aria-label', '更改所属项目');
      selector.title = '更改所属项目';
      const current = createDetachedEl(doc, 'option');
      current.value = currentProjectId;
      current.textContent = project?.name ?? currentProjectId;
      selector.append(current);
      lastProjects.filter(target => target.id !== currentProjectId).forEach(target => {
        const option = createDetachedEl(doc, 'option');
        option.value = target.id;
        option.textContent = target.name;
        selector.append(option);
      });
      selector.value = currentProjectId;
      selector.disabled = lastProjects.every(target => target.id === currentProjectId);
      selector.addEventListener('change', () => {
        const target = lastProjects.find(item => item.id === selector.value);
        if (!target || target.id === currentProjectId) {
          selector.value = currentProjectId;
          return;
        }
        selector.disabled = true;
        void actions.transfer(newId(), todo.todoId, target.id).then(token => {
          session.transferUndo = { token, todoId: todo.todoId };
          report(`已移至 ${target.name}。可撤销跨项目转移。`);
          refresh();
        }).catch(error => {
          selector.disabled = false;
          selector.value = currentProjectId;
          failing(error);
        });
      });
    }
    const section = createTodayInspectorSection(inspector, '任务', 'list-todo');
    const input = html(section, 'input', 'sws-r1-today-child-inline-title');
    input.value = todo.title;
    input.setAttribute('aria-label', '编辑任务标题');
    const description = html(section, 'textarea', 'sws-r1-today-detail-description');
    description.setAttribute('aria-label', '编辑任务描述');
    const status = html(section, 'span', 'sws-p3-project-draft-status');
    status.setAttribute('role', 'status');
    const retry = html(section, 'button', 'sws-p3-project-draft-retry', '重试保存');
    retry.type = 'button';
    retry.setAttribute('aria-label', '重试保存任务描述');
    const draftBinding = drafts.bind(todo.todoId, description, status, retry);
    draftBinding.update(todo.description);
    cleaners.push(() => draftBinding.dispose());
    input.addEventListener('change', () => {
      const value = input.value.trim();
      if (value && value !== todo.title)
        submit(() => ui.send({ kind: 'patch', todoId: todo.todoId, patch: { title: value } }));
    });
    const properties = createTodayInspectorSection(inspector, '安排与属性', 'calendar-clock');
    const estimateRow = html(properties, 'label', 'sws-p3-project-inspector-field');
    html(estimateRow, 'span', 'sws-p3-project-inspector-field-label', '预计用时');
    const estimateHost = html(estimateRow, 'span', 'sws-p3-project-inspector-estimate');
    const estimate = mountTaskEstimatePicker(estimateHost, {
      value: todo.estimatedMinutes,
      onCommit: minutes => submit(() => ui.send({ kind: 'patch', todoId: todo.todoId, patch: { estimatedMinutes: minutes } })),
    });
    cleaners.push(() => estimate.dispose());
    const dateRow = html(properties, 'label', 'sws-p3-project-inspector-field');
    html(dateRow, 'span', 'sws-p3-project-inspector-field-label', '计划日期');
    const dateInput = html(dateRow, 'input', 'sws-p3-project-date');
    dateInput.type = 'date';
    dateInput.value = todo.scheduledDate ?? '';
    dateInput.setAttribute('aria-label', '项目任务计划日期');
    dateInput.addEventListener('change', () => {
      const scheduledDate = dateInput.value || null;
      if (scheduledDate !== todo.scheduledDate)
        submit(() => ui.send({ kind: 'patch', todoId: todo.todoId, patch: { scheduledDate } }));
    });
    const importantRow = html(properties, 'label', 'sws-p3-project-inspector-field sws-p3-project-inspector-toggle');
    const importantInput = html(importantRow, 'input', '');
    importantInput.type = 'checkbox';
    importantInput.checked = todo.important;
    importantInput.setAttribute('aria-label', '标记为重要任务');
    importantInput.addEventListener('change', () => {
      if (importantInput.checked !== todo.important)
        submit(() => ui.send({ kind: 'patch', todoId: todo.todoId, patch: { important: importantInput.checked } }));
    });
    html(importantRow, 'span', 'sws-p3-project-inspector-field-label', '重要任务');
    const children = createTodayInspectorSection(inspector, '子任务', 'list-checks');
    childrenSection(children, todo, todo, 1);
    const form = html(children, 'form', 'sws-p3-project-child-quick-add');
    const childInput = html(form, 'input', 'sws-r1-today-child-inline-title');
    childInput.placeholder = '添加子任务';
    childInput.setAttribute('aria-label', '添加子任务');
    let composing = false;
    childInput.addEventListener('compositionstart', () => { composing = true; });
    childInput.addEventListener('compositionend', () => { composing = false; });
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (composing || !childInput.value.trim()) return;
      const title = childInput.value.trim();
      childInput.value = '';
      submit(() => ui.addChild(todo.todoId, todo.todoId, title));
    });
    button(form, 'plus', '添加子任务', () => form.requestSubmit());
  }
  async function paint(todos: readonly Todo[], projects: readonly CanonicalProjectCard[], ticket: number): Promise<void> {
    const byProject = new Map<string, Todo[]>();
    const projectInfos = new Map(projects.map(item => [item.id, item]));
    for (const info of projects) if (/^[A-Za-z0-9._-]{1,200}$/.test(info.id) && (onlyProjectId === null || onlyProjectId === info.id)) byProject.set(info.id, []);
    for (const todo of todos) if (todo.projectId !== null && (onlyProjectId === null || onlyProjectId === todo.projectId)) {
      if (!byProject.has(todo.projectId)) byProject.set(todo.projectId, []);
      byProject.get(todo.projectId)!.push(todo);
    }
    const ordered = await Promise.all([...byProject.keys()].map(async id =>
      [id, await owner.readOrder(id)] as const));
    if (disposed || ticket !== revision) return;
    // An active description editor may hold an empty unsaved draft. A quick
    // capture input, however, is cleared on submit and must not block repaint.
    if (host.contains(doc.activeElement) &&
      (doc.activeElement?.tagName === 'TEXTAREA' ||
        (doc.activeElement?.tagName === 'INPUT' &&
          (doc.activeElement as HTMLInputElement).value.length > 0))) return;
    cleaners.splice(0).forEach(dispose => dispose());
    host.replaceChildren();
    host.classList.add('sws-p3-projects');
    if (session.transferUndo || session.childUndo || ui.hasUndo()) {
      const undoBar = html(host, 'div', 'sws-p3-project-undo');
      if (session.transferUndo) button(undoBar, 'undo-2', '撤销跨项目转移', () => submit(async () => {
        const intent = session.transferUndo;
        if (!intent) return;
        await actions.undoTransfer(newId(), intent.token, intent.todoId);
        session.transferUndo = null;
        refresh();
      }));
      if (session.childUndo) button(undoBar, 'undo-2', '恢复原 ID 子任务', () => submit(async () => {
        const intent = session.childUndo;
        if (!intent) return;
        await ui.send({ kind: 'restore-child', todoId: intent.rootId, targetId: intent.targetId,
          removedBy: intent.removedBy, at: now() });
        session.childUndo = null;
        refresh();
      }));
      if (ui.hasUndo()) button(undoBar, 'undo-2', '撤销删除任务', () => submit(() => ui.undo()));
    }
    for (const [id, fallback] of byProject) {
      const info = projectInfos.get(id) ?? { id, name: id };
      const order = ordered.find(([key]) => key === id)?.[1];
      const known = new Map(fallback.map(todo => [todo.todoId, todo]));
      const listed = order?.verified ? order.ids.map(key => known.get(key)).filter((todo): todo is Todo => Boolean(todo)) : [];
      const seen = new Set(listed.map(todo => todo.todoId));
      const rows = [...listed, ...fallback.filter(todo => !seen.has(todo.todoId))];
      const progress = ui.runtime.query.progress({ projectId: id });
      const section = html(host, 'section', 'sws-p3-project-card');
      section.dataset.projectId = id;
      if (onlyProjectId !== null) section.classList.add('sws-p3-project-embedded');
      const header = html(section, 'header', 'sws-p3-project-header');
      if (onlyProjectId !== null) header.hidden = true;
      const glyph = html(header, 'span', 'sws-p3-project-icon');
      glyph.dataset.tone = info.tone ?? 'violet';
      setIcon(glyph, info.icon ?? 'folder-kanban');
      const identity = html(header, 'div', 'sws-p3-project-identity');
      html(identity, 'strong', 'sws-p3-project-title', info.name);
      html(identity, 'span', 'sws-p3-project-summary',
        `${rows.filter(row => !row.completed).length} 进行中 · ${rows.filter(row => row.completed).length} 已完成`);
      const track = html(section, 'span', 'sws-p3-project-progress');
      html(track, 'span', 'sws-p3-project-progress-fill').style.width = `${Math.round(progress.progress * 100)}%`;
      const form = html(section, 'form', 'sws-p3-inbox-capture sws-p3-project-quick-add');
      const input = html(form, 'input', 'sws-p3-inbox-capture-input');
      input.placeholder = '创建待办';
      input.setAttribute('aria-label', `为${info.name}创建任务`);
      let composing = false;
      input.addEventListener('compositionstart', () => { composing = true; });
      input.addEventListener('compositionend', () => { composing = false; });
      form.addEventListener('submit', event => {
        event.preventDefault();
        if (composing || !input.value.trim()) return;
        const title = input.value.trim();
        input.value = '';
        submit(async () => {
          await actions.create(newId(), { name: info.name, stableId: id, hasPersistentId: true }, newId(), title);
        });
      });
      button(form, 'arrow-up', `创建${info.name}待办`, () => form.requestSubmit());
      section.addEventListener('dragover', event => {
        if (!dragging) return;
        event.preventDefault();
      });
      section.addEventListener('drop', event => {
        if (!dragging) return;
        event.preventDefault();
        const taskId = dragging;
        dragging = null;
        const item = todos.find(todo => todo.todoId === taskId);
        if (item?.projectId === id) return;
        submit(async () => {
          const token = await actions.transfer(newId(), taskId, id);
          session.transferUndo = { token, todoId: taskId };
          refresh();
        });
      });
      const content = html(section, 'div', 'sws-p3-project-task-list sws-p3-project-content');
      const append = (task: Todo, parent: HTMLElement): void => {
        const parts = createTodayTaskCardElements(parent);
        parts.row.dataset.todoId = task.todoId;
        parts.row.classList.add('sws-p3-project-task');
        const behavior = bindTodayTaskCardBehavior(parts, task.todoId, {
          onSelect: value => ui.select(value),
          movesList: () => true,
          canRename: () => !dragging && !disposed,
          onRename: title => submit(()=>ui.send({kind:'patch',todoId:task.todoId,patch:{title}})),
          onToggle: value => submit(() => ui.toggle(value, value)),
        });
        cleaners.push(() => behavior.dispose());
        behavior.update({ title: task.title, completed: task.completed,
          important: task.important, selected: ui.selectedId === task.todoId,
          pending: ui.isPending(task.todoId) });
        parts.meta.textContent = [task.scheduledDate ?? '未安排日期', task.estimatedMinutes === null ? '' : `${task.estimatedMinutes}min`]
          .filter(Boolean).join(' · ');
        parts.meta.hidden = false;
        parts.row.draggable = true;
        parts.row.addEventListener('dragstart', event => {
          if (!event.dataTransfer) return;
          dragging = task.todoId;
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', task.todoId);
        });
        parts.row.addEventListener('dragend', () => { dragging = null; });
        parts.row.addEventListener('dragover', event => { if (dragging) event.preventDefault(); });
        parts.row.addEventListener('drop', event => {
          if (!dragging) return;
          event.stopPropagation(); event.preventDefault();
          const moving = dragging;
          dragging = null;
          const movingTodo = todos.find(todo => todo.todoId === moving);
          if (!movingTodo) return;
          if (movingTodo.projectId !== id) {
            submit(async () => { const token = await actions.transfer(newId(), moving, id); session.transferUndo = { token, todoId: moving }; refresh(); });
          } else if (moving !== task.todoId && order?.verified) {
            const ids = [...order.ids], from = ids.indexOf(moving), to = ids.indexOf(task.todoId);
            if (from < 0 || to < 0) return;
            ids.splice(to, 0, ids.splice(from, 1)[0]);
            submit(() => actions.reorder(newId(), id, order, ids));
          }
        });
        button(parts.actions, 'trash-2', `删除任务${task.title}`, () => submit(() => ui.remove(task.todoId)));
        parts.actions.hidden = false;
      };
      for (const task of rows.filter(task => !task.completed)) append(task, content);
      const finished = rows.filter(task => task.completed);
      if (finished.length) {
        const complete = html(content, 'details', 'sws-p3-project-completed');
        html(complete, 'summary', '', `已完成 (${finished.length})`);
        for (const task of finished) append(task, complete);
      }
      if (!rows.length) html(content, 'p', 'sws-p3-project-empty', '暂无项目任务');
      const selected = rows.find(todo => todo.todoId === ui.selectedId);
      if (selected) renderInspector(section, selected);
    }
    if (!byProject.size) html(host, 'p', 'sws-p3-project-empty', '尚无已绑定项目');
  }
  return {
    update(todos, projects) {
      lastProjects = projects;
      const ticket = ++revision;
      void paint(todos, projects, ticket).catch(failing);
    },
    dispose() {
      disposed = true;
      revision++;
      cleaners.splice(0).forEach(dispose => dispose());
      // Keep this UI-only session with the existing Presenter across route
      // remounts. A rejected flush stays dirty and can be retried on return.
      void drafts.flush().catch(failing);
      host.replaceChildren();
    },
  };
}
