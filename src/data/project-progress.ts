import type { NumericMetricEvaluation } from "./project-metrics";

export interface ProjectTodoItem {
  line: number;
  /** Read-only identity marker used for display ordering; never generated here. */
  stableId?: string;
  /** Projection identity from ProjectSidecar, never serialized into Markdown. */
  displayId?: string;
  indent: number;
  text: string;
  /** Optional readable Markdown continuation line immediately below the task. */
  detail?: string;
  completed: boolean;
  /** Legacy entries are completion conditions; newer everyday actions are not. */
  completionCondition: boolean;
  children: ProjectTodoItem[];
}

export interface ProjectTodoProgress {
  value: number | null;
  completedTopLevel: number;
  totalTopLevel: number;
  satisfied: boolean;
}

export interface ProjectOverallWeights {
  metrics: number;
  todos: number;
}

export interface ProjectOverallProgress {
  value: number | null;
  metricBlock: number | null;
  todoBlock: number | null;
  effectiveWeights: ProjectOverallWeights;
  completionEligible: boolean;
}

/** Parses ordinary Markdown checkboxes without creating or depending on item IDs. */
export function parseProjectTodoMarkdown(content: string): ProjectTodoItem[] {
  const roots: ProjectTodoItem[] = [];
  const stack: ProjectTodoItem[] = [];
  const lines = content.split(/\r?\n/);
  let completionCondition = true;
  for (let line = 0; line < lines.length; line++) {
    if (/^##\s+日常待办\s*$/.test(lines[line])) {
      completionCondition = false;
      stack.length = 0;
      continue;
    }
    const match = /^(\s*)-\s+\[([ xX])\]\s+(.+?)\s*$/.exec(lines[line]);
    if (!match) continue;
    const indent = match[1].replace(/\t/g, "    ").length;
    const stableId = /<!--\s*sws:project-task:([A-Za-z0-9._-]+)\s*-->/.exec(match[3])?.[1]
      ?? /<!--\s*sws-todo:([A-Za-z0-9-]+)\s*-->/.exec(match[3])?.[1];
    const item: ProjectTodoItem = {
      line,
      ...(stableId ? { stableId } : {}),
      indent,
      text: stripLegacyTodoMetadata(match[3]),
      completed: match[2].toLocaleLowerCase() === "x",
      completionCondition,
      children: []
    };
    const following = lines[line + 1] ?? "";
    const detail = /^(\s*)>\s*详情：\s*(.*?)\s*$/.exec(following);
    if (detail && detail[1].replace(/\t/g, "    ").length === indent + 2 && detail[2].trim()) {
      item.detail = detail[2].trim();
    }
    while (stack.length && stack.at(-1)!.indent >= indent) stack.pop();
    if (stack.length) stack.at(-1)!.children.push(item);
    else roots.push(item);
    stack.push(item);
  }
  return roots;
}

export function projectTodoProgress(items: ProjectTodoItem[]): ProjectTodoProgress {
  if (!items.length) return { value: null, completedTopLevel: 0, totalTopLevel: 0, satisfied: true };
  const values = items.map(projectTodoItemProgress);
  return {
    value: values.reduce((sum, value) => sum + value, 0) / values.length,
    completedTopLevel: items.filter(projectTodoItemSatisfied).length,
    totalTopLevel: items.length,
    satisfied: items.every(projectTodoItemSatisfied)
  };
}

export function projectTodoItemProgress(item: ProjectTodoItem): number {
  if (!item.children.length) return item.completed ? 100 : 0;
  const leaves = todoLeaves(item.children);
  return leaves.length ? leaves.filter((child) => child.completed).length / leaves.length * 100 : 0;
}

export function projectTodoItemSatisfied(item: ProjectTodoItem): boolean {
  if (!item.children.length) return item.completed;
  return todoLeaves(item.children).every((child) => child.completed);
}

/** Updates one checklist item in canonical Markdown. Parent toggles include all descendants. */
export function setProjectTodoItemCompletion(content: string, item: ProjectTodoItem, completed: boolean): string {
  const lines = content.split(/\r?\n/);
  const targets = [item, ...flattenProjectTodoItems(item.children)];
  const actual = flattenProjectTodoItems(parseProjectTodoMarkdown(content));
  // Validate every row before changing any: stale line numbers must never
  // complete an unrelated task after another edit inserted/moved children.
  for (const target of targets) {
    const current = actual.find((candidate) => candidate.line === target.line);
    if (!current || current.text !== target.text || current.detail !== target.detail || current.indent !== target.indent
      || current.stableId !== target.stableId || current.completionCondition !== target.completionCondition)
      throw new Error("项目待办已变化，完成状态未保存，请刷新后重试。");
  }
  const latestParent = actual.find((candidate) => candidate.line === item.line)!;
  if (flattenProjectTodoItems(latestParent.children).length !== targets.length - 1)
    throw new Error("项目子待办已变化，完成状态未保存，请刷新后重试。");
  targets.forEach((target) => {
    lines[target.line] = lines[target.line].replace(/(\s*-\s+)\[[ xX]\]/, `$1[${completed ? "x" : " "}]`);
  });
  return lines.join("\n");
}

export function calculateProjectOverallProgress(
  evaluations: NumericMetricEvaluation[],
  todos: ProjectTodoItem[],
  weights: ProjectOverallWeights = { metrics: 0.7, todos: 0.3 }
): ProjectOverallProgress {
  const weightedMetrics = evaluations.filter((evaluation) => evaluation.metric.weight > 0 && evaluation.contribution !== null);
  const metricWeight = weightedMetrics.reduce((sum, evaluation) => sum + evaluation.metric.weight, 0);
  const metricBlock = metricWeight > 0
    ? weightedMetrics.reduce((sum, evaluation) => sum + evaluation.contribution! * evaluation.metric.weight, 0) / metricWeight
    : null;
  const todo = projectTodoProgress(todos);
  const todoBlock = todo.value;
  const hasMetrics = metricBlock !== null;
  const hasTodos = todoBlock !== null;
  const requestedMetrics = Math.max(0, Number.isFinite(weights.metrics) ? weights.metrics : 0.7);
  const requestedTodos = Math.max(0, Number.isFinite(weights.todos) ? weights.todos : 0.3);
  const denominator = (hasMetrics ? requestedMetrics : 0) + (hasTodos ? requestedTodos : 0);
  const effectiveWeights = denominator > 0
    ? { metrics: hasMetrics ? requestedMetrics / denominator : 0, todos: hasTodos ? requestedTodos / denominator : 0 }
    : { metrics: 0, todos: 0 };
  const value = denominator > 0
    ? (metricBlock ?? 0) * effectiveWeights.metrics + (todoBlock ?? 0) * effectiveWeights.todos
    : null;
  const requiredMetrics = evaluations.filter((evaluation) => evaluation.metric.required);
  const conditions = todos.filter((item) => item.completionCondition);
  const hasCompletionCondition = requiredMetrics.length > 0 || conditions.length > 0;
  const requiredMetricsSatisfied = requiredMetrics.every((evaluation) => evaluation.strictSatisfied);
  return { value, metricBlock, todoBlock, effectiveWeights, completionEligible: hasCompletionCondition && requiredMetricsSatisfied && conditions.every(projectTodoItemSatisfied) };
}

export function stripLegacyTodoMetadata(value: string): string {
  return value
    .replace(/\s*<!--\s*sws:(?:project-task(?:-schedule)?|project-metric-delta|recurrence)[\s\S]*?-->/gi, "")
    .replace(/\s*<!--\s*sws-(?:todo|quantity|important|reminder)[\s\S]*?-->/gi, "")
    .trim();
}

function todoLeaves(items: ProjectTodoItem[]): ProjectTodoItem[] {
  return items.flatMap((item) => item.children.length ? todoLeaves(item.children) : [item]);
}

function flattenProjectTodoItems(items: ProjectTodoItem[]): ProjectTodoItem[] {
  return items.flatMap((item) => [item, ...flattenProjectTodoItems(item.children)]);
}
