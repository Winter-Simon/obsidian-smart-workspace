import type { FinanceTodoMetadata, TodoQuantity } from "./todo-types";
import type { FinanceTransactionType } from "./finance-types";

export interface TodoLineModel {
  indent: string;
  completed: boolean;
  text: string;
  quantity: TodoQuantity | null;
  stableId: string;
  dailyTaskId: string;
  /** Optional relation for ordinary Todo items. Never overloaded with sourcePath. */
  linkedProjectId: string;
  estimatedMinutes: number | null;
  important: boolean;
  finance: FinanceTodoMetadata | null;
  userComments: string[];
  otherSwsMetadata: string[];
  financeMetadata: string[];
}

const TASK_LINE = /^(\s*)-\s+\[([ xX])\]\s*(.*)$/;
const COMMENT = /<!--\s*([\s\S]*?)\s*-->/g;
const QUANTITY_AT_END = /:\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*([^\s:]*)\s*$/;

/** Parse a complete Markdown task line without treating user HTML comments as plugin metadata. */
export function parseTodoLine(line: string): TodoLineModel | null {
  const task = TASK_LINE.exec(line);
  if (!task) return null;

  let stableId = "";
  let dailyTaskId = "";
  let linkedProjectId = "";
  let estimatedMinutes: number | null = null;
  let important = false;
  const finance: Partial<FinanceTodoMetadata> = {};
  let financeSource = "";
  const userComments: string[] = [];
  const otherSwsMetadata: string[] = [];
  const financeMetadata: string[] = [];
  const body = task[3].replace(COMMENT, (raw, inner: string) => {
    const value = inner.trim();
    const todo = /^sws-todo:([A-Za-z0-9-]+)$/.exec(value);
    const daily = /^sws-daily-task:([A-Za-z0-9-]+)$/.exec(value);
    const project = /^sws-project-ref:([A-Za-z0-9-]+)$/.exec(value);
    const estimate = /^sws-estimate-minutes:(\d+)$/.exec(value);
    const financeEntry = parseFinanceComment(value);
    if (todo) {
      stableId ||= todo[1];
    } else if (daily) {
      dailyTaskId ||= daily[1];
    } else if (project) {
      linkedProjectId ||= project[1];
    } else if (estimate) {
      const minutes = Number(estimate[1]);
      estimatedMinutes = Number.isSafeInteger(minutes) && minutes > 0 ? minutes : null;
    } else if (value === "sws-important") {
      important = true;
    } else if (financeEntry) {
      if (financeEntry.key === "sourceType") financeSource = financeEntry.value;
      if (financeEntry.key === "financeType") finance.type = normalizeFinanceTodoType(financeEntry.value);
      if (financeEntry.key === "plannedAmount") finance.amountCents = parseIntegerCents(financeEntry.value);
      if (financeEntry.key === "categoryId") finance.category = financeEntry.value;
      if (financeEntry.key === "accountId") finance.account = financeEntry.value;
      if (financeEntry.key === "fromAccountId") finance.fromAccount = financeEntry.value;
      if (financeEntry.key === "toAccountId") finance.toAccount = financeEntry.value;
      if (financeEntry.key === "originalTransactionId") finance.originalTransactionId = financeEntry.value;
      if (financeEntry.key === "postedTransactionId") finance.postedTransactionId = financeEntry.value;
      if (financeEntry.key === "note") finance.note = decodeFinanceCommentValue(financeEntry.value);
    } else if (/^sws-finance(?:-|:)/.test(value)) {
      financeMetadata.push(raw.trim());
    } else if (/^sws(?:-|:)/.test(value)) {
      otherSwsMetadata.push(raw.trim());
    } else {
      userComments.push(raw.trim());
    }
    return " ";
  }).trim();
  const parsed = parseTodoVisibleText(body);

  return {
    indent: task[1],
    completed: task[2].toLowerCase() === "x",
    text: parsed.text,
    quantity: parsed.quantity,
    stableId,
    dailyTaskId,
    linkedProjectId,
    estimatedMinutes,
    important,
    finance: financeSource === "finance" && finance.type && Number.isSafeInteger(finance.amountCents ?? NaN)
      ? {
        type: finance.type,
        amountCents: finance.amountCents ?? 0,
        category: finance.category ?? "",
        account: finance.account ?? "",
        fromAccount: finance.fromAccount ?? "",
        toAccount: finance.toAccount ?? "",
        note: finance.note ?? "",
        originalTransactionId: finance.originalTransactionId ?? "",
        postedTransactionId: finance.postedTransactionId ?? ""
      }
      : null,
    userComments,
    otherSwsMetadata,
    financeMetadata
  };
}

/**
 * Parse the visible text and tolerate legacy corruption containing several trailing
 * quantities. The last quantity is authoritative; an omitted unit inherits the
 * nearest older quantity unit.
 */
export function parseTodoVisibleText(value: string): { text: string; quantity: TodoQuantity | null } {
  let remainder = value.trim();
  const quantities: TodoQuantity[] = [];
  while (true) {
    const match = QUANTITY_AT_END.exec(remainder);
    if (!match) break;
    quantities.push({ current: Number(match[1]), total: Number(match[2]), unit: match[3] ?? "" });
    remainder = remainder.slice(0, match.index).trimEnd();
  }
  if (!quantities.length) return { text: remainder, quantity: null };
  const latest = quantities[0];
  return {
    text: remainder,
    quantity: {
      current: latest.current,
      total: latest.total,
      unit: latest.unit || quantities.find((item) => item.unit)?.unit || ""
    }
  };
}

export function serializeTodoLine(model: TodoLineModel): string {
  const quantity = model.quantity
    ? `:${formatQuantity(model.quantity.current)}/${formatQuantity(model.quantity.total)}${model.quantity.unit}`
    : "";
  const metadata = [
    ...model.userComments,
    model.dailyTaskId ? `<!-- sws-daily-task:${model.dailyTaskId} -->` : "",
    model.linkedProjectId ? `<!-- sws-project-ref:${model.linkedProjectId} -->` : "",
    model.estimatedMinutes && model.estimatedMinutes > 0 ? `<!-- sws-estimate-minutes:${Math.trunc(model.estimatedMinutes)} -->` : "",
    model.important ? "<!-- sws-important -->" : "",
    model.stableId ? `<!-- sws-todo:${model.stableId} -->` : "",
    ...serializeFinanceTodoMetadata(model.finance),
    ...model.financeMetadata,
    ...model.otherSwsMetadata
  ].filter(Boolean);
  return `${model.indent}- [${model.completed ? "x" : " "}] ${model.text.trim()}${quantity}${metadata.length ? ` ${metadata.join(" ")}` : ""}`;
}

export function serializeFinanceTodoMetadata(finance: FinanceTodoMetadata | null): string[] {
  if (!finance) return [];
  return [
    "<!-- sws-finance-sourceType:finance -->",
    `<!-- sws-finance-financeType:${finance.type} -->`,
    `<!-- sws-finance-plannedAmount:${Math.max(0, Math.trunc(finance.amountCents))} -->`,
    finance.category ? `<!-- sws-finance-categoryId:${finance.category} -->` : "",
    finance.account ? `<!-- sws-finance-accountId:${finance.account} -->` : "",
    finance.fromAccount ? `<!-- sws-finance-fromAccountId:${finance.fromAccount} -->` : "",
    finance.toAccount ? `<!-- sws-finance-toAccountId:${finance.toAccount} -->` : "",
    finance.note ? `<!-- sws-finance-note:${encodeFinanceCommentValue(finance.note)} -->` : "",
    finance.originalTransactionId ? `<!-- sws-finance-originalTransactionId:${finance.originalTransactionId} -->` : "",
    finance.postedTransactionId ? `<!-- sws-finance-postedTransactionId:${finance.postedTransactionId} -->` : ""
  ].filter(Boolean);
}

export function updateTodoLineQuantity(
  line: string,
  current: number,
  total: number,
  stableId = ""
): string {
  const model = parseTodoLine(line);
  if (!model) return line;
  const safeCurrent = finiteNonNegative(current);
  const safeTotal = finiteNonNegative(total);
  model.quantity = { current: safeCurrent, total: safeTotal, unit: model.quantity?.unit ?? "" };
  model.completed = safeTotal > 0 && safeCurrent >= safeTotal;
  model.stableId ||= stableId;
  return serializeTodoLine(model);
}

function finiteNonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function formatQuantity(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(4)));
}

function parseFinanceComment(value: string): { key: string; value: string } | null {
  const match = /^sws-finance-(sourceType|financeType|plannedAmount|categoryId|accountId|fromAccountId|toAccountId|note|originalTransactionId|postedTransactionId):(.+)$/.exec(value);
  return match ? { key: match[1], value: match[2].trim() } : null;
}

function normalizeFinanceTodoType(value: string): FinanceTransactionType | undefined {
  return value === "expense" || value === "income" || value === "transfer" || value === "refund" ? value : undefined;
}

function parseIntegerCents(value: string): number | undefined {
  const cents = Number(value);
  return Number.isSafeInteger(cents) && cents >= 0 ? cents : undefined;
}

function encodeFinanceCommentValue(value: string): string {
  return encodeURIComponent(value.trim());
}

function decodeFinanceCommentValue(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
