import type { App, TFile } from "obsidian";

export const ACHIEVEMENT_IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "svg"]);

export function isAchievementImagePath(path: string): boolean {
  const extension = path.split(".").pop()?.toLowerCase() ?? "";
  return Boolean(path.trim()) && ACHIEVEMENT_IMAGE_EXTENSIONS.has(extension);
}

export function achievementImageResourcePath(app: App, path: string): string {
  if (!isAchievementImagePath(path)) return "";
  const file = app.vault.getAbstractFileByPath(path);
  return file && "extension" in file ? app.vault.adapter.getResourcePath(path) : "";
}

export function vaultAchievementImages(app: App): TFile[] {
  return app.vault.getFiles().filter((file) => ACHIEVEMENT_IMAGE_EXTENSIONS.has(file.extension.toLowerCase()));
}
