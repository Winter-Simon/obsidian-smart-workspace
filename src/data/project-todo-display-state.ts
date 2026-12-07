import type { App } from "obsidian";
import type { ProjectTodoItem } from "./project-progress";
import type { ProjectTodoDisplayOrders } from "./project-todo-order";
import { updateProjectSidecar } from "./project-storage";
import { DailySyncConflictError } from "./daily-sidecar-merge";
import { assertTaskWeight } from "./r1-task-progress";

/** Optional v2 sidecar extension. Sequences are scalar JSON strings because
 * the shared journal deliberately merges string arrays as unordered ID sets. */
export interface ProjectTodoDisplayState {
  identities: Record<string, { parent: string; text: string; deleted?: boolean }>;
  orders: Record<string, { sequence: string }>;
  /** R1 per-task weights owned by the project sidecar, keyed by stable display identity. */
  weights?: Record<string, number>;
}

export function copyProjectTodoDisplayState(state?: ProjectTodoDisplayState): ProjectTodoDisplayState {
  const copy = state ? JSON.parse(JSON.stringify(state)) as ProjectTodoDisplayState : { identities: {}, orders: {} } as ProjectTodoDisplayState;
  return { ...copy, weights: { ...(copy.weights ?? {}) } };
}

/** Existing canonical IDs win. Plain Markdown gets a sidecar-only identity,
 * deterministically seeded so independent devices identify the same tasks.
 * No line number participates in a persisted identity. */
export function identifyProjectTodoDisplayItems(items: ProjectTodoItem[], state: ProjectTodoDisplayState, parent = "root"): void {
  const byTitle = new Map<string, string[]>();
  for (const [id, identity] of Object.entries(state.identities)) {
    if (identity.deleted) continue;
    const key = JSON.stringify([identity.parent, identity.text]);
    const ids = byTitle.get(key) ?? [];
    ids.push(id);
    byTitle.set(key, ids);
  }
  const used = new Set<string>();
  const visit = (siblings: ProjectTodoItem[], parent: string) => {
    for (const item of siblings) {
      if (item.stableId?.startsWith("pending-")) continue;
      let id = item.stableId;
      if (!id) {
        id = byTitle.get(JSON.stringify([parent, item.text]))?.shift();
        if (!id) {
          const seed = JSON.stringify([parent, item.text]);
          let hash = 2166136261;
          for (let i = 0; i < seed.length; i++) hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619);
          const base = `display-${(hash >>> 0).toString(16)}`;
          id = base;
          for (let suffix = 1; state.identities[id] || used.has(id); suffix++) id = `${base}-${suffix}`;
          state.identities[id] = { parent, text: item.text };
        }
        item.displayId = id;
      }
      used.add(id);
      visit(item.children, `${parent}/id:${id}`);
    }
  };
  visit(items, parent);
}

export function retireProjectTodoDisplayItem(item: ProjectTodoItem, state: ProjectTodoDisplayState): void {
  if (item.displayId && state.identities[item.displayId]) state.identities[item.displayId]!.deleted = true;
  item.children.forEach((child) => retireProjectTodoDisplayItem(child, state));
}

export function projectTodoOrdersFromState(state: ProjectTodoDisplayState): ProjectTodoDisplayOrders {
  return new Map(Object.entries(state.orders).map(([scope, value]) => {
    const sequence: unknown = JSON.parse(value.sequence);
    if (!Array.isArray(sequence) || !sequence.every((key) => typeof key === "string") || new Set(sequence).size !== sequence.length)
      throw new Error("项目待办排序数据损坏，请保留侧车数据后再恢复。");
    return [scope, sequence];
  }));
}

export function projectTodoStateWithOrders(state: ProjectTodoDisplayState, orders: ProjectTodoDisplayOrders): ProjectTodoDisplayState {
  const next = copyProjectTodoDisplayState(state);
  for (const [scope, sequence] of orders) next.orders[scope] = { sequence: JSON.stringify(sequence) };
  return next;
}

/** Updates one Project Todo weight without changing Markdown, sibling order or completion facts. */
export async function saveProjectTodoWeight(app: App, projectId: string, taskKey: string, value: number, identitySnapshot?: ProjectTodoDisplayState): Promise<ProjectTodoDisplayState> {
  const weight = assertTaskWeight(value);
  if (!taskKey.includes("/id:")) throw new Error("项目任务缺少稳定身份，禁止保存权重。");
  const updated = await updateProjectSidecar(app, projectId, sidecar => {
    const state = copyProjectTodoDisplayState(sidecar.todoDisplay);
    // Persist only missing display identities so same-title legacy tasks keep stable weight keys after reorder.
    for (const [id, identity] of Object.entries(identitySnapshot?.identities ?? {})) {
      if (!state.identities[id]) state.identities[id] = identity;
    }
    state.weights![taskKey] = weight;
    sidecar.todoDisplay = state;
  });
  return copyProjectTodoDisplayState(updated.todoDisplay);
}

const pendingSaves = new WeakMap<object, Map<string, Promise<ProjectTodoDisplayState>>>();

export async function waitForProjectTodoDisplaySave(app: App, projectId: string): Promise<void> {
  let pending: Promise<ProjectTodoDisplayState> | undefined;
  while ((pending = pendingSaves.get(app.vault.adapter)?.get(projectId))) await pending.catch(() => {});
}

export function saveProjectTodoDisplayState(app: App, projectId: string, before: ProjectTodoDisplayState, next: ProjectTodoDisplayState): Promise<ProjectTodoDisplayState> {
  const snapshot = copyProjectTodoDisplayState(next);
  const write = performSave(app, projectId, copyProjectTodoDisplayState(before), snapshot);
  let pending = pendingSaves.get(app.vault.adapter);
  if (!pending) { pending = new Map(); pendingSaves.set(app.vault.adapter, pending); }
  pending.set(projectId, write);
  void write.finally(() => { if (pending.get(projectId) === write) pending.delete(projectId); }).catch(() => {});
  return write;
}

async function performSave(app: App, projectId: string, before: ProjectTodoDisplayState, next: ProjectTodoDisplayState): Promise<ProjectTodoDisplayState> {
  const result = await updateProjectSidecar(app, projectId, (sidecar) => {
    const current = copyProjectTodoDisplayState(sidecar.todoDisplay);
    for (const group of ["identities", "orders"] as const) {
      for (const key of Object.keys(next[group])) {
        const oldValue = JSON.stringify(before[group][key]), value = JSON.stringify(next[group][key]);
        if (value === oldValue) continue;
        const freshValue = JSON.stringify(current[group][key]);
        if (freshValue !== oldValue && freshValue !== value)
          throw new DailySyncConflictError(`project:${projectId}/todoDisplay/${group}/${key}`, "项目排序在另一窗口或设备已变化，请重新进入项目后重试");
        // Both groups have distinct value types; assignment is safe within each group.
        Object.assign(current[group], { [key]: next[group][key] });
      }
    }
    sidecar.todoDisplay = current;
  });
  return copyProjectTodoDisplayState(result.todoDisplay);
}
