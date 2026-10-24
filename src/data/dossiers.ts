import { App, TFile } from "obsidian";
import { SmartHomepageSettings } from "../settings";
import { parseDate } from "../utils/date";
import { DecisionItem, ReviewItem } from "./decisions";
import { loadDiaryOverviewDate, WeekDiaryDay } from "./diary";
import { ProjectItem } from "./projects";
import { ProjectWorkspaceData, ProjectWorkspaceNode } from "./workspace";
import type { ProjectLogEntry } from "./dossier-logic";
export { parseProjectLogs } from "./dossier-logic";
export type { ProjectLogEntry } from "./dossier-logic";

export interface RelatedFile {
  file: TFile;
  kind: string;
}

export interface ProjectDossierData {
  type: "project";
  project: ProjectItem;
  parent: ProjectItem | null;
  children: ProjectItem[];
  logs: ProjectLogEntry[];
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
      const node = findProjectNode(projects.projectTree, file.path);
      const parent = findParent(projects.projectTree, file.path);
      const children = node?.children.map((item) => item.project) ?? [];
      // Execution, Thoughts, Data and History each own their expensive reads.
      // History uses the execution/event stores; none of the project tabs consumes
      // parsed dossier logs, Markdown source, or the metadata backlink scan.
      return {
        type: "project",
        project,
        parent,
        children,
        logs: [],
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

function findProjectNode(nodes: ProjectWorkspaceNode[], path: string): ProjectWorkspaceNode | null {
  for (const node of nodes) {
    if (node.project.file.path === path) return node;
    const child = findProjectNode(node.children, path);
    if (child) return child;
  }
  return null;
}

function findParent(nodes: ProjectWorkspaceNode[], path: string, parent: ProjectItem | null = null): ProjectItem | null {
  for (const node of nodes) {
    if (node.project.file.path === path) return parent;
    const found = findParent(node.children, path, node.project);
    if (found) return found;
  }
  return null;
}

function frontmatterOf(app: App, file: TFile): Record<string, unknown> {
  return (app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined) ?? {};
}

function reviewTarget(app: App, file: TFile): string | null {
  const raw = String(frontmatterOf(app, file)["对应决议"] ?? "");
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
      kind: file.path.startsWith(`${settings.projectFolder}/`) ? "项目" : file.path.startsWith(`${settings.decisionFolder}/`) ? "决议" : file.path.startsWith(`${settings.diaryFolder}/`) ? "日记" : "文件"
    }));
}
