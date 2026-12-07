import { createDetachedEl } from "../ui/create-detached-el";
import { Notice } from "obsidian";
import type { JourneyEvent, JourneyImportance } from "../feedback/types";
import { journeyDisplayTitle } from "../feedback/achievements/wall";

export interface AchievementNotificationItem {
  id: string;
  title: string;
  description: string;
  date: string;
  importance: JourneyImportance;
  imageUrl?: string;
}

export interface AchievementNotificationHost {
  host: HTMLElement;
}

export function achievementNotificationItem(event: JourneyEvent, imageUrl = ""): AchievementNotificationItem {
  return {
    id: event.id,
    title: journeyDisplayTitle(event.title),
    description: event.description,
    date: event.date,
    importance: event.importance,
    imageUrl
  };
}

export function dedupeAchievementNotifications(items: AchievementNotificationItem[]): AchievementNotificationItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

export function achievementCeremonyImportance(items: AchievementNotificationItem[]): JourneyImportance {
  if (items.some((item) => item.importance === "landmark")) return "landmark";
  if (items.some((item) => item.importance === "major")) return "major";
  return "minor";
}

export class AchievementNotificationCoordinator {
  private readonly resolveHost: () => AchievementNotificationHost;
  private readonly onShown?: (items: AchievementNotificationItem[]) => void;
  private pending: AchievementNotificationItem[] = [];
  private shown = new Set<string>();
  private activeNotice: Notice | null = null;
  private dismissDelay = 5200;
  private flushQueued = false;

  constructor(
    resolveHost: () => AchievementNotificationHost,
    onShown?: (items: AchievementNotificationItem[]) => void
  ) {
    this.resolveHost = resolveHost;
    this.onShown = onShown;
  }

  enqueue(items: AchievementNotificationItem[]): void {
    dedupeAchievementNotifications(items).forEach((item) => {
      if (this.shown.has(item.id) || this.pending.some((pending) => pending.id === item.id)) return;
      this.pending.push(item);
      this.shown.add(item.id);
    });
    if (!this.pending.length || this.flushQueued) return;
    this.flushQueued = true;
    queueMicrotask(() => {
      this.flushQueued = false;
      const batch = this.pending.splice(0);
      if (batch.length) this.show(batch);
    });
  }

  dispose(): void {
    this.activeNotice?.hide();
    this.activeNotice = null;
    this.pending = [];
  }

  private show(batch: AchievementNotificationItem[]): void {
    const resolved = this.resolveHost();
    const documentRef = resolved.host.ownerDocument;
    const importance = achievementCeremonyImportance(batch);
    this.dismissDelay = importance === "landmark" ? 9000 : importance === "major" ? 7000 : 5200;
    this.activeNotice?.hide();

    const fragment = documentRef.createDocumentFragment();
    const card = createDetachedEl(documentRef, "section");
    card.className = `sws-achievement-notification-card is-${importance}`;
    card.setAttribute("role", "status");

    const head = createDetachedEl(documentRef, "div");
    head.className = "sws-achievement-notification-head";
    const heading = createDetachedEl(documentRef, "div");
    heading.className = "sws-achievement-notification-heading";
    const glyph = createDetachedEl(documentRef, "span");
    glyph.className = "sws-achievement-notification-glyph";
    glyph.textContent = "🌟";
    const label = createDetachedEl(documentRef, "strong");
    label.textContent = batch.length === 1
      ? importance === "landmark" ? "里程碑达成" : importance === "major" ? "重要成就达成" : "成就达成"
      : `${batch.length} 项成就达成`;
    heading.append(glyph, label);
    const close = createDetachedEl(documentRef, "button");
    close.className = "sws-achievement-notification-close";
    close.type = "button";
    close.setAttribute("aria-label", "关闭成就通知");
    close.title = "关闭";
    close.textContent = "×";
    close.addEventListener("click", () => this.activeNotice?.hide());
    head.append(heading, close);
    card.append(head);

    const list = createDetachedEl(documentRef, "div");
    list.className = "sws-achievement-notification-list";
    batch.forEach((item) => list.appendChild(this.renderItem(item, documentRef)));
    card.append(list);

    const footer = createDetachedEl(documentRef, "div");
    footer.className = "sws-achievement-notification-footer";
    footer.textContent = `${batch[batch.length - 1]?.date ?? ""} · 已记入成就历史`;
    card.append(footer);
    fragment.append(card);
    const notice = new Notice(fragment, this.dismissDelay);
    notice.containerEl.addClass("sws-achievement-native-notice");
    notice.messageEl.addClass("sws-achievement-native-message");
    this.activeNotice = notice;
    this.onShown?.(batch);
  }

  private renderItem(item: AchievementNotificationItem, documentRef: Document): HTMLElement {
    const row = createDetachedEl(documentRef, "article");
    row.className = `sws-achievement-notification-item is-${item.importance}${item.imageUrl ? " has-image" : ""}`;
    if (item.imageUrl) {
      const image = createDetachedEl(documentRef, "img");
      image.className = "sws-achievement-notification-image";
      image.src = item.imageUrl;
      image.alt = "";
      image.addEventListener("error", () => image.remove());
      row.appendChild(image);
    }
    const copy = createDetachedEl(documentRef, "div");
    copy.className = "sws-achievement-notification-copy";
    const title = createDetachedEl(documentRef, "strong");
    title.textContent = item.title;
    copy.appendChild(title);
    if (item.description) {
      const description = createDetachedEl(documentRef, "div");
      description.className = "sws-achievement-notification-description";
      description.textContent = item.description;
      copy.appendChild(description);
    }
    row.appendChild(copy);
    return row;
  }
}
