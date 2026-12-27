import { propertyText } from "../utils/property-text";
import { App, TFile } from "obsidian";
import { SmartHomepageSettings } from "../settings";
import { parseDate } from "../utils/date";
import { DecisionItem, ReviewItem } from "./decisions";
import { loadDiaryOverviewDate, WeekDiaryDay } from "./diary";
import { ProjectItem } from "./projects";
import { ProjectWorkspaceData } from "./workspace";

export interface RelatedFile {
  file: TFile;
  kind: string;
}

export interface ProjectDossierData {
  type: "project";
  project: ProjectItem;
  related: RelatedFile[];
  source: string;
}

export interface DecisionDossierData {
  type: "decision";
  decision: DecisionItem | null;
  reviews: ReviewItem[];
  related: RelatedFile[];
  source: string;
  frontmatter: Record<string, unknown>;
}

export interface DiaryDossierData {
  type: "diary";
  day: WeekDiaryDay;
  related: RelatedFile[];
  source: string;
  frontmatter: Record<string, unknown>;
}

export type DossierData = ProjectDossierData | DecisionDossierData | DiaryDossierData;

export async function loadDossierData(
  app: App,
  settings: SmartHomepageSettings,
  kind: string,
  file: TFile,
  projects: ProjectWorkspaceData,
  decisions: DecisionItem[],
  reviews: ReviewItem[]
): Promise<DossierData> {
  if (kind === "项目") {
    const project = projects.projects.find((item) => item.file.path === file.path);
    if (project) {
      return {
        type: "project",
        project,
        related: [],
        source: ""
      };
    }
  }
  const source = await app.vault.read(file);
  const related = relatedFiles(app, file, settings);
  if (kind === "日记") {
    const date = parseDate(file.basename) ?? new Date(file.stat.ctime);
    return {
      type: "diary",
      day: await loadDiaryOverviewDate(app, settings, date),
      related,
      source,
      frontmatter: frontmatterOf(app, file)
    };
  }
  const decision = decisions.find((item) => item.file.path === file.path) ?? null;
  const targetName = decision?.file.basename ?? reviewTarget(app, file) ?? file.basename;
  return {
    type: "decision",
    decision,
    reviews: reviews.filter((item) => item.target === targetName || item.file.path === file.path),
    related,
    source,
    frontmatter: frontmatterOf(app, file)
  };
}

function frontmatterOf(app: App, file: TFile): Record<string, unknown> {
  return (app.metadataCache.getFileCache(file)?.frontmatter) ?? {};
}

function reviewTarget(app: App, file: TFile): string | null {
  const raw = propertyText(frontmatterOf(app, file)["对应决议"] ?? "");
  const match = /\[\[([^|\]]+)/.exec(raw);
  return (match?.[1] ?? raw).split("/").pop()?.replace(/\.md$/, "") ?? null;
}

function relatedFiles(app: App, target: TFile, settings: SmartHomepageSettings): RelatedFile[] {
  const paths = new Set<string>();
  const resolved = app.metadataCache.resolvedLinks;
  Object.entries(resolved[target.path] ?? {}).forEach(([path]) => paths.add(path));
  Object.entries(resolved).forEach(([source, links]) => { if (links[target.path]) paths.add(source); });
  paths.delete(target.path);
  return Array.from(paths)
    .map((path) => app.vault.getAbstractFileByPath(path))
    .filter((file): file is TFile => file instanceof TFile)
    .slice(0, 30)
    .map((file) => ({
      file,
      kind: file.path.startsWith(`${settings.projectFolder}/`) && frontmatterOf(app,file)["sw-project-context"] === undefined ? "项目" : file.path.startsWith(`${settings.decisionFolder}/`) ? "决议" : file.path.startsWith(`${settings.diaryFolder}/`) ? "日记" : "文件"
    }));
}
