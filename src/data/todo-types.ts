import type { ParsedTask } from "../utils/markdown";
import type { TFile } from "obsidian";
import type { FinanceTransactionType } from "./finance-types";
import type { CompletionUndoSnapshot } from "./todo-completion";

/** 数量（current / total + 单位），如 `40/80个`。 */
export interface TodoQuantity {
  current: number;
  total: number;
  unit: string;
}

export interface TodoDetailsValue {
  title: string;
  description: string;
  quantity: TodoQuantity | null;
  reminderAt: string;
  important: boolean;
  linkedProjectId?: string;
  estimatedMinutes?: number | null;
  /** Present only for the rich-editor subtree transaction. */
  children?: TodoChildDraft[];
}

export interface TodoChildDraft extends SubTodoDetailsValue {
  stableId?: string;
  completed: boolean;
  depth: number;
}

export interface SubTodoDetailsValue {
  title: string;
  quantity: TodoQuantity | null;
}

export interface TodaySubTodo extends ParsedTask {
  weight?: number;
  stableId?: string;
  parentLine: number;
  depth: number;
  quantity: TodoQuantity | null;
  /** Nested task tree used by progress aggregation; `TodayTodo.children` stays flat for rendering and locating lines. */
  children?: TodaySubTodo[];
}

export interface FinanceTodoMetadata {
  type: FinanceTransactionType;
  amountCents: number;
  category: string;
  account: string;
  fromAccount: string;
  toAccount: string;
  note: string;
  originalTransactionId: string;
  postedTransactionId: string;
}

export type TodoSource = "ordinary" | "daily-template" | "project";

export type TodoFileRef = Pick<TFile, "path" | "basename">;
export type MarkdownTodo<F extends TodoFileRef = TFile> = TodoFields & { storage?: "markdown"; file: F };
export type TodayTodo = MarkdownTodo | (TodoFields & { storage: "daily-sidecar"; file: TodoFileRef });

interface TodoFields extends ParsedTask {
  weight?: number;
  stableId?: string;
  important: boolean;
  quantity: TodoQuantity | null;
  description: string;
  reminderAt: string;
  reminderLine: number | null;
  finance?: FinanceTodoMetadata | null;
  children: TodaySubTodo[];
  bulkCompletionUndo?: CompletionUndoSnapshot;
  /** Root nodes of the nested task tree, derived from the flat task lines. */
  progressChildren?: TodaySubTodo[];
  endLine: number;
  sourcePath: string;
  scheduleDate: string;
  draftPath: string;
  draftInvestigationId: string;
  dailyTaskId: string;
  /** Relation metadata for ordinary Todo; project source remains sourcePath. */
  linkedProjectId: string;
  estimatedMinutes: number | null;
  source: TodoSource;
}

/**
 * 数量待办的稳定身份，用于在文件变化后重新定位真实 task 行。
 * lineHint 只是提示，不能作为身份。
 */
export interface TodoLocator {
  id?: string;
  filePath?: string;
  taskText: string;
  depth: number;
  parentText?: string;
  lineHint?: number;
}
