import type { App } from 'obsidian';
import type { ProjectWorkspaceData } from '../data/workspace';
import { bindProjectMetadata } from '../todo/project-metadata-adapter';
import { PROJECTS, PROJECT_TASKS, PROJECTIONS, THOUGHTS, WRITING } from './format';
import { relativePath } from './diary';
import type { PortableWorkspace } from './workspace';
import type { WritingHistory } from '../notes/writing-history';

/** The business directory can be internally complete before the Markdown
 * transfer finishes. These references are hints, never deletion instructions. */
export function missingSources(
  app: App,
  data: ProjectWorkspaceData,
  workspace: PortableWorkspace,
  projects: readonly string[]
): string[] {
  const missing = new Set<string>();
  const known = new Set(
    bindProjectMetadata(data.projects)
      .map((binding) => binding.projectId)
      .filter(Boolean)
  );
  const project = (id: string) => {
    if (id && !known.has(id)) missing.add(id);
  };
  const note = (path: unknown) => {
    if (relativePath(path) && !app.vault.getAbstractFileByPath(path)) missing.add(path);
  };
  for (const id of projects) project(id);
  for (const path of workspace.paths()) {
    if (path.startsWith(THOUGHTS + '/')) {
      const thought = JSON.parse(workspace.get(path)!);
      if (!thought.deleted) {
        note(thought.path);
        project(thought.projectId);
      }
    } else if (path.startsWith(PROJECTIONS + '/')) {
      const journal = JSON.parse(workspace.get(path)!);
      for (const target of [journal.start, journal.end]) if (target && !target.removed) note(target.filePath);
    } else if (path.startsWith(PROJECTS + '/')) {
      const meta = JSON.parse(workspace.get(path)!);
      if (!known.has(meta.projectId)) note(meta.bodyPath);
      if (meta.taskPath.startsWith(PROJECT_TASKS + '/') && workspace.get(meta.taskPath) === undefined)
        missing.add(meta.taskPath);
    }
  }
  const counts = workspace.get(WRITING);
  if (counts) for (const file of (JSON.parse(counts) as WritingHistory).files) if (!file.removed) note(file.path);
  for (const item of data.projects) {
    const unresolved = app.metadataCache.unresolvedLinks?.[item.file.path];
    for (const link of Object.keys(unresolved ?? {})) if (link) missing.add(link);
    const cover = item.cover;
    if (cover.kind === 'image') note(cover.path);
  }
  return [...missing].sort();
}
