import { App, TFile } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { daysBetween, parseDate } from "../utils/date";
import { exactStatusMatch } from "./status";
import { deriveDecisionDate } from "./decision-date";
import { createDecisionStableId } from "./decision-identity";
export { createDecisionStableId, resolveDecisionSource } from "./decision-identity";

export interface DecisionItem {
  file: TFile;
  stableId: string;
  runtimeKey: string;
  hasPersistentId: boolean;
  name: string;
  nature: string;
  status: string;
  supervision: string;
  intervalDays: number;
  latestReview: ReviewItem | null;
  daysSinceReview: number | null;
  conclusion: string;
  abnormal: boolean;
  due: boolean;
  reason: string;
  date: string;
}

export interface ReviewItem {
  file: TFile;
  target: string;
  targetPath: string;
  date: Date | null;
  execution: string;
  effect: string;
  conclusion: string;
}

function text(value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => String(item)).join("、");
  return String(value ?? "").trim();
}

function cleanWikiTarget(value: unknown): string {
  const raw = text(value);
  const match = /\[\[([^|\]]+)/.exec(raw);
  const target = match ? match[1] : raw;
  return target.replace(/\.md$/, "").trim();
}

function resolveTarget(target: string, decisions: TFile[]): TFile | null {
  const normalized = target.replace(/\\/g, "/");
  const exact = decisions.find((file) => file.path.replace(/\.md$/, "") === normalized);
  if (exact) return exact;
  const basename = normalized.split("/").pop();
  const matches = decisions.filter((file) => file.basename === basename);
  return matches.length === 1 ? matches[0] : null;
}

function isDaily(supervision: string): boolean {
  return supervision.includes("日度") || supervision.includes("每日") || supervision.includes("每天");
}

function isBadReview(review: ReviewItem | null): boolean {
  if (!review) return false;
  return reviewFieldIsAbnormal(review.execution, EXECUTION_ABNORMAL) ||
    reviewFieldIsAbnormal(review.effect, EFFECT_ABNORMAL) ||
    reviewFieldIsAbnormal(review.conclusion, CONCLUSION_ABNORMAL);
}

const EXECUTION_ABNORMAL = new Set(["未落实", "未执行", "部分落实"]);
const EFFECT_ABNORMAL = new Set(["不佳"]);
const CONCLUSION_ABNORMAL = new Set(["整改", "修订", "需要修改", "废止", "停止", "暂停", "暂缓", "调整执行"]);

export function reviewFieldIsAbnormal(value: string, abnormalValues: ReadonlySet<string>): boolean {
  return exactStatusMatch(value, abnormalValues);
}

function decisionConclusion(review: ReviewItem | null): string {
  if (!review) return "未审查";
  if (review.conclusion) return review.conclusion;
  if (isBadReview(review)) return "需要处理";
  return "待定";
}

export async function loadDecisions(app: App, settings: SmartHomepageSettings): Promise<DecisionItem[]> {
  const decisionFiles = app.vault
    .getMarkdownFiles()
    .filter((file) => file.path.startsWith(`${settings.decisionFolder}/`));
  const reviews = await loadReviews(app, settings);

  const today = new Date();
  const items: DecisionItem[] = [];
  const identityCounts = new Map<string, number>();
  decisionFiles.forEach((file) => {
    const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
    const id = text(frontmatter?.["决议ID"]);
    if (id) identityCounts.set(id, (identityCounts.get(id) ?? 0) + 1);
  });

  for (const file of decisionFiles) {
    const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
    if (!frontmatter || text(frontmatter["类型"]) !== "决议" || text(frontmatter["状态"]) !== "生效") continue;

    const supervision = text(frontmatter["监督"]);
    const intervalDays = isDaily(supervision) ? 1 : settings.defaultReviewDays;
    const latestReview = reviews.find((review) => review.targetPath === file.path.replace(/\.md$/, "") || (review.targetPath === file.basename && decisionsWithSameName(decisionFiles, file) === 1)) ?? null;
    const daysSinceReview = latestReview?.date ? daysBetween(latestReview.date, today) : null;
    const abnormal = isBadReview(latestReview);
    const due = !latestReview || abnormal || (daysSinceReview !== null && daysSinceReview >= intervalDays);
    const reason = !latestReview
      ? "从未审查"
      : abnormal
        ? "最近异常"
        : daysSinceReview !== null && daysSinceReview >= intervalDays
          ? `${daysSinceReview} 天未审查`
          : "正常";

    let stableId = text(frontmatter["决议ID"]);
    const hasPersistentId = Boolean(stableId);
    if (!stableId) {
      stableId = createDecisionStableId();
      await app.fileManager.processFrontMatter(file, (current) => { if (!text(current["决议ID"])) current["决议ID"] = stableId; });
    }
    const runtimeKey = hasPersistentId && (identityCounts.get(stableId) ?? 0) > 1 ? `${stableId}::${file.path}` : stableId;
    items.push({
      file,
      stableId,
      runtimeKey,
      hasPersistentId,
      name: file.basename,
      nature: text(frontmatter["性质"]) || "未定",
      status: text(frontmatter["状态"]),
      supervision: supervision || "默认周期",
      intervalDays,
      latestReview,
      daysSinceReview,
      conclusion: decisionConclusion(latestReview),
      abnormal,
      due,
      reason
      ,date: deriveDecisionDate(frontmatter, file.basename)
    });
  }

  return items.sort((a, b) => {
    if (a.due !== b.due) return a.due ? -1 : 1;
    if (a.abnormal !== b.abnormal) return a.abnormal ? -1 : 1;
    const ad = a.daysSinceReview ?? Number.MAX_SAFE_INTEGER;
    const bd = b.daysSinceReview ?? Number.MAX_SAFE_INTEGER;
    return bd - ad || a.name.localeCompare(b.name, "zh-Hans-CN");
  });
}


export async function loadReviews(app: App, settings: SmartHomepageSettings): Promise<ReviewItem[]> {
  const reviewFiles = app.vault
    .getMarkdownFiles()
    .filter((file) => file.path.startsWith(`${settings.reviewFolder}/`));
  return reviewFiles
    .map((file): ReviewItem | null => {
      const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
      if (!frontmatter || text(frontmatter["类型"]) !== "审议") return null;
      const targetPath = cleanWikiTarget(frontmatter["对应决议"]);
      return {
        file,
        target: targetPath.split("/").pop() ?? targetPath,
        targetPath,
        date: parseDate(frontmatter["日期"]),
        execution: text(frontmatter["执行情况"]),
      effect: text(frontmatter["效果评价"] ?? frontmatter["效果评估"]),
        conclusion: text(frontmatter["审查结论"])
      };
    })
    .filter((item): item is ReviewItem => Boolean(item))
    .sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0));
}

function decisionsWithSameName(files: TFile[], target: TFile): number {
  return files.filter((file) => file.basename === target.basename).length;
}
