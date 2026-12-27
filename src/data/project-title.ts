import { t } from '../i18n/messages';
import { type App, type FileSystemAdapter, TFolder, TFile } from 'obsidian';
import { getWorkspaceDisplayName } from '../utils/display';
import { legacyDailyTodoFenceEnabled } from './daily-todo-fence';
import { sharedMachineJournalEnabled } from './machine-sync-store';
import { checkTarget, CONTEXT_KEY, validateNotePath } from './project-context-files';
import { isProjectBodyPath } from './project-path';
import { projectSidecarPath } from './project-storage';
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
  if (!next || /[/\\\r\n]/.test(title)) throw Error(t('projects.invalidName'));
  validateNotePath(next);
  const name = original.slice(0,start) + next + original.slice(start + label.length);
  if (getWorkspaceDisplayName(name) !== next) throw Error(t('projects.hiddenTitle'));
  return name;
}

// Keep the containing folder (and any other notes or attachments) in place.
export function projectEditPath(source: string, title: string): string {
  const start = source.lastIndexOf('/') + 1;
  const original = source.slice(start, -3);
  if (getWorkspaceDisplayName(original) === title.trim()) return source;
  return source.slice(0, start) + newBasename(original, title) + '.md';
}

export async function checkProjectEdit(app: App, folder: string, project: ProjectItem, source: string, target: string) {
  const { file, stableId } = project;
  if (!titleOwnerAvailable(app, project) || file.path !== source || project.id !== source ||
      file.basename !== project.name || app.vault.getAbstractFileByPath(source) !== file ||
      !isProjectBodyPath(folder, source) || source.slice(0, source.lastIndexOf('/')) !== target.slice(0, target.lastIndexOf('/')))
    throw Error(t('projects.editConflict'));
  await checkTarget(app, source, true);
  if (project.legacyReadOnly && await app.vault.adapter.exists(projectSidecarPath(stableId)))
    throw Error(t('projects.editConflict'));
  if (target !== source) await checkTarget(app, target);
  const root = app.vault.getAbstractFileByPath(folder);
  if (!(root instanceof TFolder)) throw Error(t('projects.editConflict'));
  const key = (name: string) => name.normalize().toLowerCase();
  const name = key(target.slice(target.lastIndexOf('/') + 1, -3));
  for (const peer of projectNotes(root)) {
    if (peer === file) continue;
    const cache = app.metadataCache.getFileCache(peer);
    if (!cache) throw Error(t('projects.indexPending'));
    const fm = cache.frontmatter;
    if (!fm?.['项目类型'] || CONTEXT_KEY in fm) continue;
    if (String(fm['项目ID'] ?? fm.id ?? '').trim() === stableId) throw Error(t('projects.ambiguousProject'));
    if (target !== source && key(peer.basename) === name) throw Error(t('projects.duplicateName'));
  }
}
