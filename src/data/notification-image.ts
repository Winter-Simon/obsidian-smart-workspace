const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".ico"]);

export function isNotificationImagePath(path: string): boolean {
  const normalized = path.trim().toLocaleLowerCase();
  const dot = normalized.lastIndexOf(".");
  return dot >= 0 && IMAGE_EXTENSIONS.has(normalized.slice(dot));
}

export function resolveNotificationImagePath(selectedPath: string, fallbackPath: string, vaultBasePath?: string): string {
  const selected = normalizeFilePath(selectedPath.trim());
  const fallback = normalizeFilePath(fallbackPath);
  const chosen = selected && isNotificationImagePath(selected) ? selected : fallback;
  return vaultBasePath ? `${vaultBasePath.replace(/[\\/]+$/, "")}\\${chosen.replace(/\//g, "\\")}` : chosen;
}

function normalizeFilePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/{2,}/g, "/");
}
