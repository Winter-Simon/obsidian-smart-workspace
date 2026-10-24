export interface AchievementImagePreviewEvent {
  preventDefault: () => void;
  stopPropagation: () => void;
}

export function activateAchievementImagePreview(event: AchievementImagePreviewEvent, open: () => void): void {
  event.preventDefault();
  event.stopPropagation();
  open();
}

export function isAchievementImagePreviewKey(key: string, repeat = false): boolean {
  return !repeat && (key === "Enter" || key === " ");
}
