import { normalizePath } from "obsidian";

export function normalizeProjectSourcePath(value: string): string {
  const normalized = normalizePath(value.trim().replace(/\\/g, "/"));
  return normalized && !normalized.toLocaleLowerCase().endsWith(".md") ? `${normalized}.md` : normalized;
}


export function resolveProjectSource<T extends { id: string; path: string }>(
  projects: T[],
  sourceId: string,
  sourcePath: string,
  explicitRepairMapping: Readonly<Record<string, string>> = {}
): T | null {
  const normalizedPath = normalizeProjectSourcePath(sourcePath);
  if (normalizedPath) {
    const exact = projects.find((project) => normalizeProjectSourcePath(project.path) === normalizedPath);
    if (exact) return exact;
  }
  if (sourceId) {
    const matches = projects.filter((project) => project.id === sourceId);
    if (matches.length === 1) return matches[0];
    if (normalizedPath && matches.length > 1) {
      const aliases = matches.filter((project) => conservativeProjectBasenameAlias(normalizedPath, project.path));
      if (aliases.length === 1) return aliases[0];
    }
  }
  const mappedPath = Object.entries(explicitRepairMapping)
    .find(([legacyPath]) => normalizeProjectSourcePath(legacyPath) === normalizedPath)?.[1];
  if (mappedPath) {
    const mapped = projects.filter((project) => normalizeProjectSourcePath(project.path) === normalizeProjectSourcePath(mappedPath));
    if (mapped.length === 1) return mapped[0];
  }
  return null;
}


export function conservativeProjectBasenameAlias(oldPath: string, currentPath: string): boolean {
  const oldName = projectBasename(oldPath);
  const currentName = projectBasename(currentPath);
  if (!oldName || !currentName) return false;
  if (oldName === currentName) return true;
  if (!currentName.startsWith(oldName)) return false;
  return /^[（(【\[〈《·—\-]/.test(currentName.slice(oldName.length));
}


function projectBasename(value: string): string {
  return normalizeProjectSourcePath(value).split("/").pop()?.replace(/\.md$/i, "").trim() ?? "";
}
