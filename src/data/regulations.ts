import { App, TFile } from "obsidian";
import { SmartHomepageSettings } from "../settings";
import { ReviewItem } from "./decisions";
import { getWorkspaceDisplayName } from "../utils/display";

export interface RegulationItem {
  file: TFile;
  name: string;
  type: string;
  status: string;
  nature: string;
  supervision: string;
  latestReview: ReviewItem | null;
}

export async function loadRegulations(app: App, settings: SmartHomepageSettings, reviews: ReviewItem[]): Promise<RegulationItem[]> {
  const files = app.vault.getMarkdownFiles().filter((file) => file.path.startsWith(`${settings.decisionFolder.replace(/\/$/, "")}/`));
  const items = await Promise.all(files.map(async (file) => {
    const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
    const type = text(frontmatter?.["类型"]);
    if (type !== "决议" && type !== "战略") return null;
    return {
      file,
      name: getWorkspaceDisplayName(file.basename),
      type,
      status: text(frontmatter?.["状态"]) || "档案",
      nature: text(frontmatter?.["性质"]) || "未定",
      supervision: text(frontmatter?.["监督"]) || "—",
      latestReview: reviews.find((review) => review.targetPath === file.path.replace(/\.md$/, "") || (review.target === file.basename && files.filter((candidate) => candidate.basename === file.basename).length === 1)) ?? null
    };
  }));
  return items.filter((item): item is RegulationItem => Boolean(item)).sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
}

function text(value: unknown): string {
  if (Array.isArray(value)) return value.map(String).join("、");
  return String(value ?? "").trim();
}
