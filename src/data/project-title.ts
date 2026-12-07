import { propertyText } from "../utils/property-text";
import { parseYaml, type App, type FileSystemAdapter, TFolder, TFile } from 'obsidian';
import { getWorkspaceDisplayName } from '../utils/display';
import { serializeOwnerWrite } from '../utils/serialized-write';
import { legacyDailyTodoFenceEnabled } from './daily-todo-fence';
import { sharedMachineJournalEnabled } from './machine-sync-store';
import { checkTarget, CONTEXT_KEY, validateNotePath } from './project-context-files';
import { markdownCacheFor } from './markdown-cache';
import { isProjectBodyPath } from './project-path';
import { projectSidecarPath, readProjectSidecar, updateProjectSidecar } from './project-storage';
import type { ProjectItem } from './projects';

// Traverse the in-memory project subtree, not all Markdown in the Vault.
function* projectNotes(folder: TFolder): Generator<TFile> {
  for (const child of folder.children) {
    if (child instanceof TFolder) {
      if (child.name !== '_tasks') yield* projectNotes(child);
    } else if (child instanceof TFile && child.extension.toLowerCase() === 'md') yield child;
  }
}

export function titleOwnerAvailable(app: App, project: ProjectItem): boolean {
  if (!project.hasPersistentId || !/^[\w.-]{1,200}$/.test(project.stableId) || (project.retention && project.retention !== 'active') ||
      !legacyDailyTodoFenceEnabled(app.vault.adapter) || !app.fileManager?.renameFile ||
      typeof (app.vault.adapter as FileSystemAdapter).getBasePath !== 'function') return false;
  return project.legacyReadOnly ? project.legacyReadOnly.reason === 'missing-sidecar' && project.legacyReadOnly.sourcePath === project.file.path
    : sharedMachineJournalEnabled(app.vault.adapter) && project.sidecar.migration?.status === 'complete'
      && project.sidecar.taskPath !== project.file.path;
}

function newBasename(original: string, title: string): string {
  // Display hides at most a date prefix and a trailing .md in the basename.
  const label = getWorkspaceDisplayName(original);
  const start = original.replace(/\.md$/i,'').length - label.length;
  const next = title.trim();
  if (!next || /[/\\\r\n]/.test(title)) throw Error('请输入有效的项目名称。');
  validateNotePath(next);
  const name = original.slice(0,start) + next + original.slice(start + label.length);
  if (getWorkspaceDisplayName(name) !== next) throw Error('名称带有会被隐藏的日期或扩展名，请换一个。');
  return name;
}

function assertReferences(fields: Record<string, unknown>, names: Set<string>) {
  const links = fields['项目联系'];
  for (const link of Array.isArray(links) ? links : [links]) {
    const raw = String(link ?? '');
    const target = (/\[\[([^|\]]+)/.exec(raw)?.[1] ?? raw).trim().replace(/\\/g,'/').replace(/\.md$/i,'');
    if (names.has(target)) throw Error('现有项目联系使用了这个名称或路径，请先处理关联。');
  }
}

/** Basename is the name owner. No draft, YAML write, mkdir or task relocation. */
export async function renameProjectTitle(app: App, folder: string, project: ProjectItem, source: string, title: string) {
  const {file, stableId} = project;
  const current = () => titleOwnerAvailable(app, project) && file.path === source && project.id === source &&
    file.basename === project.name && app.vault.getAbstractFileByPath(source) === file;
  return serializeOwnerWrite(app.vault.adapter, 'project-edit:' + stableId, async () => {
    if (!current() || !isProjectBodyPath(folder, source)) throw Error('项目位置或写入权限已变化，请刷新。');
    const name = newBasename(file.basename,title);
    const target = source.slice(0,source.lastIndexOf('/')+1) + name + '.md';
    if (target === source) return;
    const bodyOnly = !!project.legacyReadOnly;
    const references = new Set([project.name,name,source.slice(0,-3),target.slice(0,-3)]);
    await checkTarget(app,source,true);
    await checkTarget(app,target);
    const original = await app.vault.read(file);
    const fields = parseYaml(/^---\r?\n([\s\S]*?)\r?\n---/.exec(original)?.[1] ?? '') as Record<string,unknown> | null;
    if (!fields?.['项目类型'] || CONTEXT_KEY in fields || propertyText(fields['项目ID'] ?? fields.id ?? '').trim() !== stableId ||
        ['archived','deleted'].includes(String(fields['项目保留状态']))) throw Error('项目身份或保留状态已变化，请刷新。');
    assertReferences(fields,references);
    // Only cached headers, only on a changed name. Never load other note bodies.
    const root = app.vault.getAbstractFileByPath(folder);
    if (!(root instanceof TFolder)) throw Error('项目目录索引未就绪。');
    for (const peer of projectNotes(root)) {
      if (peer === file) continue;
      const cache = app.metadataCache.getFileCache(peer);
      if (!cache) throw Error('项目索引未就绪，请稍后再试。');
      const fm = cache.frontmatter;
      if (!fm?.['项目类型'] || CONTEXT_KEY in fm) continue;
      if (String(fm['项目ID'] ?? fm.id ?? '').trim() === stableId) throw Error('项目 ID 重复，不能改名。');
      assertReferences(fm,references);
    }
    async function ownerPath() {
      if (bodyOnly) {
        if (await app.vault.adapter.exists(projectSidecarPath(stableId))) throw Error('项目存储已变化，请刷新。');
        return source;
      }
      const sidecar = await readProjectSidecar(app,stableId);
      if (!sidecar || sidecar.migration.status !== 'complete' || sidecar.taskPath === source || sidecar.taskPath === target)
        throw Error('无法确认项目存储，请刷新。');
      return sidecar.bodyPath;
    }
    if (await ownerPath() !== source || await app.vault.read(file) !== original || !current()) throw Error('项目来源已变化，请刷新。');
    let attemptedPathWrite = false;
    try {
      await app.fileManager.renameFile(file,target);
      if (file.path !== target || app.vault.getAbstractFileByPath(target) !== file || await app.vault.read(file) !== original)
        throw Error('改名后项目原文或路径已变化。');
      if (bodyOnly) await ownerPath();
      else {
        await updateProjectSidecar(app,stableId,sidecar => {
          if (sidecar.bodyPath !== source || sidecar.taskPath === source || sidecar.taskPath === target)
            throw Error('项目存储路径已变化。');
          // The shared owner normalizes metric weights on every update. Never
          // use a title edit as implicit repair of a malformed historical seed.
          if (sidecar.metrics.some(metric => metric.weight !== Math.max(0, Number(metric.weight) || 0)))
            throw Error('项目指标存储需要复核，不能仅改名。');
          attemptedPathWrite = true;
          sidecar.bodyPath = target;
        });
        if (await ownerPath() !== target) throw Error('项目路径未确认保存。');
      }
    } catch (error) {
      if (file.path !== source) {
        // Lost acknowledgement: accept only two confirmed matching owners.
        // Roll back the native move only if it is still exclusively ours.
        const path = await ownerPath().catch(() => '');
        if (file.path !== target || app.vault.getAbstractFileByPath(target) !== file || await app.vault.read(file) !== original ||
            app.vault.getAbstractFileByPath(source)) throw Error('改名期间发生冲突，已保留现场，请核对：' + target);
        if (!(attemptedPathWrite && path === target)) {
          if (path !== source) throw Error('无法确认存储路径，已保留现场：' + target);
          await checkTarget(app,source);
          await checkTarget(app,target,true);
          if (file.path !== target || app.vault.getAbstractFileByPath(target) !== file || await app.vault.read(file) !== original)
            throw Error('恢复前项目又发生变化，已保留现场：' + target);
          await app.fileManager.renameFile(file,source);
          if (file.path !== source || app.vault.getAbstractFileByPath(source) !== file)
            throw Error('原位置未确认恢复，请核对：' + source);
          throw error;
        }
      } else throw error;
    }
    markdownCacheFor(app).rename(source,target);
    project.id = target;
    project.name = name;
    project.sidecar.bodyPath = target;
    if (bodyOnly) {
      project.legacyReadOnly!.sourcePath = target;
      project.taskPath = project.sidecar.taskPath = target; // in-memory projection of the same body
    }
  });
}
