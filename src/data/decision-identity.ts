export function createDecisionStableId(randomUuid?: () => string): string {
  const uuid = randomUuid?.() ?? globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `decision-${uuid.toLocaleLowerCase()}`;
}

/** Exact path wins; otherwise only a unique stable ID may resolve a decision source. */
export function resolveDecisionSource<T extends { id: string; path: string }>(decisions: T[], sourceId: string, sourcePath: string): T | null {
  const normalizedPath = sourcePath.replace(/\\/g, "/").replace(/\.md$/i, "");
  if (normalizedPath) {
    const exact = decisions.filter((item) => item.path.replace(/\\/g, "/").replace(/\.md$/i, "") === normalizedPath);
    if (exact.length === 1) return exact[0];
  }
  if (!sourceId) return null;
  const matches = decisions.filter((item) => item.id === sourceId);
  return matches.length === 1 ? matches[0] : null;
}
