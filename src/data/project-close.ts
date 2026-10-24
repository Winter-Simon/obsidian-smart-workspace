import { parseYaml, stringifyYaml, normalizePath, type App, type TFile } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import type { ProjectItem } from "./projects";
import { createProjectStableId } from "./project-identity";
import { projectCompletionEvent, projectMaintenanceCompletionGateSatisfied } from "./project-lifecycle";
import { upsertManualJourneyEventInVault } from "./journey-service";
import { commitMarkdownBatch, type MarkdownChange } from "./markdown-batch";
import { formatDate } from "../utils/date";
import { updateProjectSidecar } from "./project-storage";

/** The project is written last: a successful close implies every requested target exists. */
export async function closeProject(app: App, settings: SmartHomepageSettings, project: ProjectItem, date = formatDate(new Date())): Promise<void> {
  if (!projectMaintenanceCompletionGateSatisfied(project, date)) throw new Error(`维护型项目需维持至 ${project.dueDate ? formatDate(project.dueDate) : "计划日期"} 后方可结项。`);
  if (!project.completionEligible || project.completed || project.abolished || project.lifecycleState === "establishing") throw new Error("项目结项条件已变化，请重新检查。");
  const read = async (rawPath: string): Promise<{ path: string; content: string | null }> => {
    const path = normalizePath(rawPath.trim());
    if (!path || !path.endsWith(".md")) throw new Error("结项目标必须是 Markdown 文件。");
    const file = app.vault.getAbstractFileByPath(path);
    if (file && !("extension" in file)) throw new Error(`目标路径为文件夹：${path}`);
    return { path, content: file ? await app.vault.read(file as TFile) : null };
  };
  const source = await read(project.file.path);
  if (source.content === null) throw new Error("项目文件已移动或删除。");
  const frontmatterMatch = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source.content);
  const frontmatter = frontmatterMatch ? parseYaml(frontmatterMatch[1]) as Record<string, unknown> : {};
  if (!frontmatter || typeof frontmatter !== "object" || Array.isArray(frontmatter)) throw new Error("项目 frontmatter 无法读取。");
  if (frontmatter["完成情况"] === true || ["已完成", "废止", "立项中"].includes(String(frontmatter["状态"]))) throw new Error("项目状态已变化，请重新打开后结项。");
  const projectId = String(frontmatter["项目ID"] || (project.hasPersistentId ? project.stableId : createProjectStableId()));
  const changes: MarkdownChange[] = [];
  const body = frontmatterMatch ? source.content.slice(frontmatterMatch[0].length) : source.content;
  const after = `---\n${stringifyYaml({ ...frontmatter, "项目ID": projectId, "完成情况": true, "状态": "已完成", "结项日期": date }).trimEnd()}\n---\n${body}`;
  changes.push({ path: source.path, before: source.content, after });
  await commitMarkdownBatch(app, changes);
  await upsertManualJourneyEventInVault(app, settings, projectCompletionEvent(project, projectId, date));
  await updateProjectSidecar(app, projectId, (sidecar) => ({
    ...sidecar,
    events: [{ id: `project-complete:${projectId}`, date, kind: "completed", title: "项目结项", summary: "完成条件已严格满足，项目正式结项。" }, ...sidecar.events.filter((event) => event.id !== `project-complete:${projectId}`)]
  }));
}
