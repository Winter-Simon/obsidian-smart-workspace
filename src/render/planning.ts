import { createDetachedEl } from "../ui/create-detached-el";
import { Notice } from "obsidian";
import type SmartHomepagePlugin from "../main";
import type { TodayTodo } from "../data/todo-types";
import { readTodosForDate } from "../data/diary";
import { calendarMovePolicy } from "../data/calendar";
import { conflictingPlanningIds, planningWeekDates } from "../data/planning-model";
import { addDateOnlyDays, todayDateOnly } from "../utils/date";
import { clearTaskSelection, rememberTaskSelection, renderR1TaskInspector, renderR1TaskRow, selectedTaskId } from "./r1-task";
import { createR1Drawer } from "./r1-drawer";
import { TodayQuickAddQueue } from "./today-quick-add";

/** Seven-day SP-like planning projection; each change goes through the existing task owner. */
const planningAnchors = new WeakMap<SmartHomepagePlugin, string>();
const planningRefreshes = new WeakMap<HTMLElement, () => Promise<void>>();
/** Refresh only the date-column surface after a write, preserving the app shell. */
export async function refreshPlanningWorkspace(root: HTMLElement): Promise<void> {
  await planningRefreshes.get(root)?.();
}
type Day = { date: string; tasks: TodayTodo[] };

export async function renderPlanningWorkspace(plugin: SmartHomepagePlugin, parent: HTMLElement): Promise<string> {
  const root = parent.createDiv("sws-planning-workspace");
  let generation = 0;
  let dragging: { task: TodayTodo; date: string } | null = null;
  const anchor = planningAnchors.get(plugin) ?? todayDateOnly();
  planningAnchors.set(plugin, anchor);
  const report = (error: unknown) => new Notice("规划表：" + (error instanceof Error ? error.message : String(error)), 5000);

  const show = async (): Promise<void> => {
    const generationHere = ++generation;
    const dates = planningWeekDates(planningAnchors.get(plugin) ?? todayDateOnly());
    const days: Day[] = await Promise.all(dates.map(async date => ({
      date, tasks: await readTodosForDate(plugin.app, plugin.settings, date)
    })));
    if (generation !== generationHere || plugin.workspaceLevel !== "week") return;
    const conflicts = conflictingPlanningIds(days);
    const priorScroll = root.querySelector<HTMLElement>(".sws-planning-grid")?.scrollLeft ?? 0;
    const stage = createDetachedEl(root.ownerDocument, "div");
    stage.className = "sws-planning-stage";
    const toolbar = stage.createDiv("sws-planning-toolbar");
    const header = toolbar.createDiv("sws-planning-heading");
    header.createEl("h2", { text: "规划表" });
    const controls = toolbar.createDiv("sws-planning-controls");
    const changeWeek = (delta: number) => {
      planningAnchors.set(plugin, addDateOnlyDays(planningAnchors.get(plugin) ?? todayDateOnly(), delta)!);
      void show().catch(report);
    };
    controls.createEl("button", { text: "‹", attr: { type: "button", title: "上一周", "aria-label": "规划表上一周" } })
      .addEventListener("click", () => changeWeek(-7));
    controls.createEl("button", { text: "今天", attr: { type: "button" } })
      .addEventListener("click", () => { planningAnchors.set(plugin, todayDateOnly()); void show().catch(report); });
    controls.createEl("button", { text: "›", attr: { type: "button", title: "下一周", "aria-label": "规划表下一周" } })
      .addEventListener("click", () => changeWeek(7));

    if (conflicts.size) stage.createDiv({
      cls: "sws-planning-conflict",
      text: `检测到 ${conflicts.size} 个重复任务 ID；对应任务暂不可拖动，原数据未修改。`
    });
    const grid = stage.createDiv("sws-planning-grid");
    const inspectorHost = stage.createEl("aside", { cls: "sws-r1-inspector-drawer", attr: { "aria-label": "规划表任务详情" } });
    const drawer = createR1Drawer(inspectorHost);
    const closeDrawer = () => {
      drawer.close();
      clearTaskSelection(plugin);
      grid.querySelectorAll<HTMLElement>(".sws-r1-task-row").forEach(row => row.removeClass("is-selected"));
    };
    stage.addEventListener("keydown", event => {
      if (event.key === "Escape" && drawer.isOpen()) { event.preventDefault(); closeDrawer(); }
    });
    const select = (task: TodayTodo) => {
      rememberTaskSelection(plugin, task);
      drawer.open();
      renderR1TaskInspector(plugin, inspectorHost, task, {
        close: closeDrawer,
        changed: show
      });
      grid.querySelectorAll<HTMLElement>(".sws-r1-task-row").forEach(item =>
        item.toggleClass("is-selected", item.dataset.taskId === task.stableId));
    };

    for (const { date, tasks } of days) {
      const column = grid.createDiv("sws-planning-day");
      column.dataset.planningDate = date;
      column.toggleClass("is-today", date === todayDateOnly());
      const dayLabel = new Date(date + "T12:00:00");
      const head = column.createDiv("sws-planning-day-header");
      head.createSpan({ text: dayLabel.toLocaleDateString("zh-CN", { weekday: "long" }), cls: "sws-planning-weekday" });
      head.createSpan({ text: date.slice(5).replace("-", "/"), cls: "sws-planning-day-number" });
      const open = tasks.filter(task => !task.completed);
      let openCount = open.length;
      let estimate = tasks.reduce((sum, task) => sum + Math.max(0, task.estimatedMinutes ?? 0), 0);
      const summary = head.createDiv("sws-planning-day-summary");
      const updateSummary = () => {
        summary.setText(estimate > 0 ? `预计：${estimate} 分钟 · ${openCount} 项待办` : `${openCount} 项待办`);
      };
      updateSummary();

      const list = column.createDiv("sws-planning-tasks");
      if (!open.length) list.createDiv({ cls: "sws-planning-empty", text: "没有任务" });
      const renderOpenTask = (task: TodayTodo): void => {
        const row = renderR1TaskRow(plugin, list, task, { onSelect: select, afterChange: show, compact: true });
        const movable = task.source === "ordinary" && Boolean(task.stableId)
          && !conflicts.has(task.stableId!) && calendarMovePolicy(task.source, false).movable;
        if (!movable) return;
        row.draggable = true;
        row.setAttr("title", "拖动以重新安排日期；点击标题查看详情");
        row.addEventListener("dragstart", event => {
          dragging = { task, date };
          event.dataTransfer?.setData("text/plain", task.stableId!);
          if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
        });
        row.addEventListener("dragend", () => { dragging = null; });
      };
      open.forEach(renderOpenTask);

      const add = column.createDiv("sws-planning-create");
      const trigger = add.createEl("button", { cls: "sws-planning-add", text: "+  添加", attr: { type: "button" } });
      const form = add.createEl("form", { cls: "sws-planning-create-form" });
      form.hidden = true;
      const input = form.createEl("input", {
        type: "text", placeholder: "任务名称", attr: { "aria-label": `在 ${date} 创建任务` }
      });
      const pendingInteractionIds: number[] = [];
      const quickAdd = new TodayQuickAddQueue<TodayTodo>(async title => {
        const interactionId = pendingInteractionIds.shift();
        if (interactionId) plugin.renderInstrumentation.markInteractionPhase(interactionId, "queue-start");
        const created = await plugin.addCalendarQuickTodo(date, title, interactionId);
        if (!created?.stableId) throw new Error("任务未创建：日期可能已经收卷");
        return created;
      });
      const closeForm = () => { form.hidden = true; trigger.hidden = false; input.value = ""; };
      let composing = false;
      trigger.addEventListener("click", () => { trigger.hidden = true; form.hidden = false; input.focus({ preventScroll: true }); });
      input.addEventListener("compositionstart", () => { composing = true; });
      input.addEventListener("compositionend", () => { composing = false; });
      const enqueueTitle = (title: string): void => {
        const preview = list.createDiv("sws-r1-task-row sws-planning-pending-row");
        preview.setAttr("aria-busy", "true");
        preview.createSpan({ text: title, cls: "sws-planning-pending-title" });
        const commit = (): void => {
          const interactionId = plugin.renderInstrumentation.beginInteraction("planner", "quick-add");
          pendingInteractionIds.push(interactionId);
          plugin.renderInstrumentation.markInteractionPhase(interactionId, "optimistic");
          void quickAdd.enqueue(title).then(async created => {
            plugin.renderInstrumentation.markInteractionPhase(interactionId, "dom-patch-start");
            if (!list.isConnected) {
              if (root.isConnected) await show().catch(report);
            } else {
              preview.remove();
              if (!tasks.some(task => task.stableId === created.stableId)) {
                tasks.push(created);
                list.querySelector(".sws-planning-empty")?.remove();
                renderOpenTask(created);
                openCount++;
                estimate += Math.max(0, created.estimatedMinutes ?? 0);
                updateSummary();
              }
            }
            plugin.renderInstrumentation.markInteractionPhase(interactionId, "dom-patch-end");
            plugin.renderInstrumentation.finishInteraction(interactionId, "success");
          }).catch(error => {
            plugin.renderInstrumentation.markInteractionPhase(interactionId, "dom-patch-start");
            report(error);
            if (preview.isConnected) {
              preview.removeClass("is-pending");
              preview.addClass("is-failed");
              preview.setAttr("aria-busy", "false");
              preview.setAttr("aria-label", `创建失败：${title}`);
              const retry = preview.createEl("button", { cls: "sws-planning-pending-retry", text: "重试", attr: { type: "button" } });
              retry.addEventListener("click", () => {
                retry.remove();
                preview.removeClass("is-failed");
                preview.addClass("is-pending");
                preview.setAttr("aria-busy", "true");
                commit();
              });
            }
            plugin.renderInstrumentation.markInteractionPhase(interactionId, "dom-patch-end");
            plugin.renderInstrumentation.finishInteraction(interactionId, "error");
          });
        };
        preview.addClass("is-pending");
        commit();
      };
      input.addEventListener("keydown", event => {
        if ((event.isComposing || composing) && event.key === "Enter") { event.preventDefault(); return; }
        if (event.key === "Escape") { event.preventDefault(); closeForm(); trigger.focus(); }
      });
      form.addEventListener("submit", event => {
        event.preventDefault();
        if (composing) return;
        const title = input.value.trim();
        if (!title || title.length > 500) return;
        input.value = "";
        input.focus({ preventScroll: true });
        enqueueTitle(title);
      });
      const completed = tasks.filter(task => task.completed);
      if (completed.length) {
        const group = column.createEl("details", { cls: "sws-planning-completed" });
        group.createEl("summary", { text: `已完成 ${completed.length}` });
        for (const task of completed) renderR1TaskRow(plugin, group, task, { onSelect: select, afterChange: show, compact: true });
      }
      column.addEventListener("dragover", event => {
        if (!dragging || dragging.date === date) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      });
      column.addEventListener("drop", event => {
        if (!dragging || dragging.date === date) return;
        event.preventDefault();
        const { task } = dragging;
        dragging = null;
        void (async () => {
          await plugin.transferCalendarTodo(task, { kind: "date", date }, "move");
        })().catch(report);
      });
    }
    // A fresh page is staged off-DOM and committed once; task selection never rebuilds the grid.
    if (generation === generationHere) {
      root.replaceChildren(stage);
      grid.scrollLeft = priorScroll;
      const selected = selectedTaskId(plugin);
      const visibleSelection = days.flatMap(day => day.tasks).find(task => Boolean(task.stableId && task.stableId === selected));
      if (visibleSelection) select(visibleSelection);
      else drawer.close();
    }
  };
  planningRefreshes.set(root, show);
  await show();
  const dates = planningWeekDates(planningAnchors.get(plugin) ?? todayDateOnly());
  return `${dates[0].slice(5)}–${dates[6].slice(5)}`;
}
