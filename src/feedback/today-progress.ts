import type { TodaySubTodo, TodayTodo } from "../data/todo-types";

export type TodayProgressCategory = "keyTasks" | "projectPlans" | "normalTodos" | "habits";
export type TodayScoreSourceType = "todo" | "project" | "habit";
export const TODAY_PROGRESS_SCORING_VERSION = "commitment-weighted-v3";

export interface TodayProgressWeights {
  keyTasks: number;
  projectPlans: number;
  normalTodos: number;
  habits: number;
}

/** A leaf execution fact inside one top-level item. */
export interface TodayWorkUnit {
  id: string;
  category: TodayProgressCategory;
  progress: number;
}

/** One real top-level item participating once in the global weighted average. */
export interface TodayScoreItem {
  id: string;
  name: string;
  category: TodayProgressCategory;
  sourceType: TodayScoreSourceType;
  sourceId: string;
  progress: number;
  weight: number;
  childLeafIds: string[];
  units: TodayWorkUnit[];
}

export interface TodayProgressCategoryResult {
  progress: number;
  workUnitCount: number;
  available: boolean;
}

export interface TodayProgressResult {
  value: number;
  items: TodayScoreItem[];
  categories: Record<TodayProgressCategory, TodayProgressCategoryResult>;
  weights: TodayProgressWeights;
  /** Category shares are diagnostic only; `value` is calculated directly from items. */
  effectiveWeights: TodayProgressWeights;
  /** Flattened leaves retained for diagnostics and quantity lookup compatibility. */
  units: TodayWorkUnit[];
}

const CATEGORIES: TodayProgressCategory[] = ["keyTasks", "projectPlans", "normalTodos", "habits"];
const PRIORITY: Record<TodayProgressCategory, number> = { keyTasks: 4, projectPlans: 3, habits: 2, normalTodos: 1 };

export function clampProgress(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

export function quantityProgress(current: number, total: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(total) || total <= 0) return null;
  return clampProgress(current / total);
}

export function leafProgress(todo: Pick<TodayTodo, "completed" | "quantity"> | Pick<TodaySubTodo, "completed" | "quantity">): number {
  const quantity = todo.quantity ? quantityProgress(todo.quantity.current, todo.quantity.total) : null;
  return quantity ?? (todo.completed ? 1 : 0);
}

interface ProgressTreeItem {
  stableId?: string;
  text?: string;
  completed: boolean;
  quantity: { current: number; total: number; unit: string } | null;
  children?: ProgressTreeItem[];
}

export function collectLeafUnits(items: ProgressTreeItem[], category: TodayProgressCategory, identitySeed = ""): TodayWorkUnit[] {
  const result: TodayWorkUnit[] = [];
  const visit = (item: ProgressTreeItem, path: string): void => {
    if (item.children?.length) item.children.forEach((child, index) => visit(child, `${path}.${index}`));
    else {
      const id = item.stableId || (identitySeed ? `legacy-${stableHash(`${identitySeed}|${path}|${item.text ?? ""}`)}` : "");
      if (id) result.push({ id, category, progress: leafProgress(item) });
    }
  };
  items.forEach((item, index) => visit(item, String(index)));
  return result;
}

export function createTodayScoreItem(
  tree: ProgressTreeItem,
  identity: { id: string; name: string; category: TodayProgressCategory; sourceType: TodayScoreSourceType; sourceId?: string },
  identitySeed = identity.id
): TodayScoreItem {
  const units = collectLeafUnits([tree], identity.category, identitySeed);
  const progress = units.length ? units.reduce((sum, unit) => sum + unit.progress, 0) / units.length : leafProgress(tree);
  return {
    id: identity.id,
    name: identity.name,
    category: identity.category,
    sourceType: identity.sourceType,
    sourceId: identity.sourceId ?? identity.id,
    progress,
    weight: 0,
    childLeafIds: units.map((unit) => unit.id),
    units
  };
}

export function calculateTodayProgress(items: TodayScoreItem[], weights: TodayProgressWeights): TodayProgressResult {
  const safeWeights = sanitizeWeights(weights);
  const byId = new Map<string, TodayScoreItem>();
  items.forEach((source) => {
    if (!source.id) return;
    const item = normalizeItem(source, safeWeights);
    const current = byId.get(item.id);
    if (!current || PRIORITY[item.category] > PRIORITY[current.category]) byId.set(item.id, item);
  });
  const unique = Array.from(byId.values());
  const denominator = unique.reduce((sum, item) => sum + item.weight, 0);
  const numerator = unique.reduce((sum, item) => sum + item.progress * item.weight, 0);
  const categories = Object.fromEntries(CATEGORIES.map((category) => {
    const values = unique.filter((item) => item.category === category).map((item) => item.progress);
    return [category, {
      progress: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0,
      workUnitCount: values.length,
      available: values.length > 0
    }];
  })) as Record<TodayProgressCategory, TodayProgressCategoryResult>;
  const effectiveWeights = Object.fromEntries(CATEGORIES.map((category) => {
    const categoryWeight = unique.filter((item) => item.category === category).reduce((sum, item) => sum + item.weight, 0);
    return [category, denominator > 0 ? categoryWeight / denominator : 0];
  })) as unknown as TodayProgressWeights;
  const value = denominator > 0 ? numerator / denominator * 100 : 0;
  return {
    value: Math.round(value * 100) / 100,
    items: unique,
    categories,
    weights: safeWeights,
    effectiveWeights,
    units: unique.flatMap((item) => item.units)
  };
}

/** Patch one leaf in the complete in-memory day snapshot and re-aggregate its parent. */
export function updateTodayScoreItemLeaf(items: TodayScoreItem[], leafId: string, progress: number): TodayScoreItem[] {
  return items.map((item) => {
    if (!item.units.some((unit) => unit.id === leafId)) return item;
    const units = item.units.map((unit) => unit.id === leafId ? { ...unit, progress: clampProgress(progress) } : unit);
    return {
      ...item,
      units,
      childLeafIds: units.map((unit) => unit.id),
      progress: units.length ? units.reduce((sum, unit) => sum + unit.progress, 0) / units.length : item.progress
    };
  });
}

function normalizeItem(item: TodayScoreItem, weights: TodayProgressWeights): TodayScoreItem {
  const units = item.units.map((unit) => ({ ...unit, category: item.category, progress: clampProgress(unit.progress) }));
  const progress = units.length ? units.reduce((sum, unit) => sum + unit.progress, 0) / units.length : clampProgress(item.progress);
  return { ...item, progress, weight: weights[item.category], childLeafIds: units.map((unit) => unit.id), units };
}

function sanitizeWeights(weights: TodayProgressWeights): TodayProgressWeights {
  return {
    keyTasks: Math.max(0, Number(weights.keyTasks) || 0),
    projectPlans: Math.max(0, Number(weights.projectPlans) || 0),
    // Ordinary Todos are backlog inventory: they remain in items/categories for
    // diagnostics, but never enter the live completion numerator/denominator.
    normalTodos: 0,
    habits: Math.max(0, Number(weights.habits) || 0)
  };
}

function stableHash(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).toUpperCase();
}

export function formatTodayProgress(value: number): string {
  if (!Number.isFinite(value)) return "0%";
  return `${Number(value.toFixed(2))}%`;
}

export function defaultTodayProgressWeights(): TodayProgressWeights {
  return { keyTasks: 40, projectPlans: 25, normalTodos: 0, habits: 15 };
}
