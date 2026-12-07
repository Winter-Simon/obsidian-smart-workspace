export type FinanceTransactionType = "expense" | "income" | "transfer" | "refund";
export type FinanceAccountKind = "cash" | "bank" | "wallet" | "savings" | "other";
export type FinanceCategoryKind = "expense" | "income" | "shared";
export type FinanceRegistrySection = "accounts" | "categories" | "budgets" | "snapshots";

export interface FinanceTransaction {
  id: string;
  date: string;
  time: string;
  type: FinanceTransactionType;
  amountCents: number;
  categoryId: string;
  accountId: string;
  fromAccountId: string;
  toAccountId: string;
  note: string;
  originalTransactionId: string;
  sourceTodoId: string;
  postedTransactionId: string;
  sourcePath: string;
  sourceLine: number;
}

export interface FinanceAccount {
  id: string;
  name: string;
  kind: FinanceAccountKind;
  openingDate: string;
  initialBalanceCents: number;
  archived: boolean;
  emergencyFund: boolean;
  note: string;
}

export interface FinanceCategory {
  id: string;
  name: string;
  kind: FinanceCategoryKind;
  archived: boolean;
  note: string;
}

export interface FinanceBudget {
  id: string;
  month: string;
  categoryId: string;
  amountCents: number;
  note: string;
}

export interface FinanceSnapshot {
  id: string;
  month: string;
  revision: number;
  incomeCents: number;
  expenseCents: number;
  netCents: number;
  budgetCents: number;
  budgetUsedCents: number;
  transactionCount: number;
  signature: string;
  sealedAt: string;
  status: "sealed" | "dirty";
}

export interface FinanceRegistry {
  accounts: FinanceAccount[];
  categories: FinanceCategory[];
  budgets: FinanceBudget[];
  snapshots: FinanceSnapshot[];
}

export interface FinanceAccountBalance {
  account: FinanceAccount;
  balanceCents: number;
}

export interface FinanceMonthSummary {
  month: string;
  enabledDate: string;
  incomeCents: number;
  expenseCents: number;
  refundCents: number;
  transferCents: number;
  netCents: number;
  transactionCount: number;
  expenseTransactionCount: number;
  incomeTransactionCount: number;
  refundTransactionCount: number;
  transferTransactionCount: number;
  budgetCents: number;
  budgetUsedCents: number;
  budgetUsage: number | null;
  savingsRate: number | null;
  currentAssetCents: number;
  emergencyFundCents: number;
  emergencyFundTargetCents: number;
  emergencyFundProgress: number | null;
  status: "open" | "sealed" | "dirty";
  closeRevision: number;
  closeAt: string;
}

export interface FinanceReconcileStatus {
  currentStreak: number;
  bestStreak: number;
  totalDays: number;
  streakStart: string;
  todayReconciled: boolean;
}

export interface FinanceWorkspaceData {
  registry: FinanceRegistry;
  transactions: FinanceTransaction[];
  reconciledDates: string[];
  reconcile: FinanceReconcileStatus;
  balances: FinanceAccountBalance[];
  months: FinanceMonthSummary[];
  currentMonth: FinanceMonthSummary;
  positiveMonthCount: number;
  transactionCount: number;
  financeReadyDate: string;
}

export interface FinanceExpenseDay {
  date: string;
  expenseCents: number;
  transactionCount: number;
}

export interface FinanceExpenseTrend {
  days: FinanceExpenseDay[];
  totalCents: number;
  averageCents: number;
  todayCents: number;
  highestCents: number;
  hasExpense: boolean;
}

export interface FinanceExpenseCoordinate extends FinanceExpenseDay {
  x: number;
  y: number;
}

export interface FinanceOriginalTransactionChoice {
  id: string;
  label: string;
  type: FinanceTransactionType;
  amountCents: number;
  remainingRefundableCents: number;
  refundableCents: number;
  categoryId: string;
  accountId: string;
  category: string;
  account: string;
  note: string;
}

export interface FinanceBudgetPreview {
  categoryId: string;
  categoryName: string;
  budgetCents: number;
  usedCents: number;
}
