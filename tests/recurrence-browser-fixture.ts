import { DailyTaskEditorModal } from "../src/actions/habit-modals";
import { ProjectTaskEditorModal } from "../src/actions/project-task-modal";
import { ProjectCloseModal } from "../src/actions/project-close-modal";
import { ProjectReviewModal } from "../src/actions/project-review-modal";
import { renderProjectTaskProjection } from "../src/render/modules/todos";
import { parseDailyTemplateTasks } from "../src/data/daily-tasks";
import { appendProjectTaskContent, parseProjectTasks } from "../src/data/project-tasks";
import { mutateProjectOccurrence, parseProjectOccurrences, projectOccurrenceTask, reconcileProjectOccurrences } from "../src/data/project-occurrences";
import { normalizeRecurrenceDraft, reviseRecurrence } from "../src/data/recurrence";
import { formatDate } from "../src/utils/date";

const host = window as any;
host.showRecurrenceFixture = (kind: string, count = 10) => {
  const root = document.querySelector("#fixture") as HTMLElement; root.empty();
  const today = formatDate(new Date());
  const recurrence = reviseRecurrence(null, normalizeRecurrenceDraft({ kind: "interval-days", interval: 3 }, today), today, "once");
  const source = appendProjectTaskContent("# 项目正文\n", { id: "PT-READ", title: "阅读并整理实验记录", description: "记录关键结论和下一步待验证的问题。", recurrence, childLines: Array.from({ length: count }, (_, i) => `    - [ ] 阅读章节 ${i + 1}:0/2章 <!-- sws-todo:CHILD-${i} -->`) }).content;
  const tasks = parseProjectTasks(source);
  const project: any = { name: "实验记录", stableId: "P-ONE", runtimeKey: "P-ONE", file: { path: "项目/实验记录.md" }, lifecycleState: "pending", startDate: null, projectTasks: tasks, completionChecklist: [], metricDeltaTasks: [], metrics: [], metricEvaluations: [], input: {}, output: {} };
  let content = reconcileProjectOccurrences(source, project, tasks, today).content;
  project.occurrences = parseProjectOccurrences(content);
  host.fixtureSnapshot = () => parseProjectOccurrences(content);
  const app = {} as any;
  const save = async (value: unknown) => { host.fixtureSaved = value; };
  if (kind === "daily") {
    const daily = parseDailyTemplateTasks(`- [ ] 阅读 <!-- sws-daily-task:TASK-READ -->\n${Array.from({ length: count }, (_, i) => `    - [ ] 章节 ${i + 1}:0/2章`).join("\n")}`)[0];
    new DailyTaskEditorModal(app, "修改每日任务", daily, save).open();
  } else if (kind === "project") new ProjectTaskEditorModal(app, tasks[0], save).open();
  else if (kind === "close") new ProjectCloseModal(app, project.name, tasks, save).open();
  else if (kind === "review") new ProjectReviewModal(app, project, today, save, async (task) => { content = mutateProjectOccurrence(content, task.id, task.occurrenceDate!, { kind: "skip" }, today); }).open();
  else {
    const expanded = new Map<string, boolean>();
    const render = () => { root.empty(); renderProjectTaskProjection(plugin, root, { project, task: projectOccurrenceTask(tasks[0], parseProjectOccurrences(content)[0]), carryover: false }, false); };
    const plugin: any = { settings: { progressDisplay: "ring", progressRingSize: 38, progressRingStroke: 4 }, isTodoExpanded: (key: string) => expanded.get(key) ?? false, setTodoExpanded: (key: string, value: boolean) => expanded.set(key, value), openFile() {},
      updateProjectOccurrence: async (_project: unknown, task: any, action: any) => { content = mutateProjectOccurrence(content, task.id, task.occurrenceDate, action, today); render(); } };
    render();
  }
};
