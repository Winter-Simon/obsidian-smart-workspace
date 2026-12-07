export interface StatisticsTooltipEnvironment {
  createTooltip: () => HTMLElement;
  viewport: () => { width: number; height: number };
  setTimer: (callback: () => void, delay: number) => number;
  clearTimer: (handle: number) => void;
}

export interface StatisticsMonthTooltip {
  date: string;
  progress: string;
  record: string;
  tone: "orange" | "purple" | "blue" | "green" | "gray";
}

export interface StatisticsTooltipMetrics {
  createCount: number;
  contentUpdateCount: number;
  positionUpdateCount: number;
}

const browserEnvironment = (owner: HTMLElement): StatisticsTooltipEnvironment => ({
  createTooltip: () => owner.ownerDocument.body.createDiv("sws-statistics-tooltip"),
  viewport: () => ({ width: owner.win.innerWidth, height: owner.win.innerHeight }),
  setTimer: (callback, delay) => owner.win.setTimeout(callback, delay),
  clearTimer: (handle) => owner.win.clearTimeout(handle)
});

/** Owns one persistent, lazily-created tooltip for one Month workspace. */
export class StatisticsTooltipController {
  private owner: HTMLElement;
  private environment: StatisticsTooltipEnvironment;
  private hoverIntentMs: number;
  private tooltip: HTMLElement | null = null;
  private titleEl: HTMLElement | null = null;
  private progressEl: HTMLElement | null = null;
  private recordEl: HTMLElement | null = null;
  private anchor: Element | null = null;
  private pendingAnchor: Element | null = null;
  private pendingContent: StatisticsMonthTooltip | null = null;
  private showTimer = 0;
  private contentSignature = "";
  private disposed = false;
  private counters: StatisticsTooltipMetrics = { createCount: 0, contentUpdateCount: 0, positionUpdateCount: 0 };

  constructor(
    owner: HTMLElement,
    environment: StatisticsTooltipEnvironment = browserEnvironment(owner),
    hoverIntentMs = 1000
  ) {
    this.owner = owner;
    this.environment = environment;
    this.hoverIntentMs = hoverIntentMs;
  }

  scheduleShow(anchor: Element, content: StatisticsMonthTooltip): void {
    if (!this.valid(anchor)) return;
    this.cancelPending();
    if (this.anchor === anchor) return;
    if (this.anchor && this.anchor !== anchor) this.conceal();
    this.pendingAnchor = anchor;
    this.pendingContent = content;
    this.showTimer = this.environment.setTimer(() => {
      const pendingAnchor = this.pendingAnchor;
      const pendingContent = this.pendingContent;
      this.showTimer = 0;
      this.pendingAnchor = null;
      this.pendingContent = null;
      if (pendingAnchor && pendingContent && this.valid(pendingAnchor)) this.show(pendingAnchor, pendingContent);
    }, this.hoverIntentMs);
  }

  show(anchor: Element, content: StatisticsMonthTooltip): void {
    if (!this.valid(anchor)) return;
    this.cancelPending();
    const changedAnchor = this.anchor !== anchor;
    this.anchor = anchor;
    this.ensureTooltip();
    const signature = `${content.tone}\u0000${content.date}\u0000${content.progress}\u0000${content.record}`;
    if (signature !== this.contentSignature) {
      this.tooltip!.className = `sws-statistics-tooltip tone-${content.tone}`;
      this.titleEl!.setText(content.date);
      this.progressEl!.setText(content.progress);
      this.recordEl!.setText(content.record);
      this.contentSignature = signature;
      this.counters.contentUpdateCount++;
    }
    this.tooltip!.hidden = false;
    if (changedAnchor) this.positionAt(anchor);
  }

  leave(anchor: Element): void {
    if (this.pendingAnchor === anchor) this.cancelPending();
    if (this.anchor === anchor) this.conceal();
  }

  hide(anchor?: Element): void {
    if (anchor && this.anchor !== anchor) return;
    this.cancelPending();
    this.conceal();
  }

  dispose(): void {
    if (this.disposed) return;
    this.cancelPending();
    this.tooltip?.remove();
    this.tooltip = null;
    this.titleEl = null;
    this.progressEl = null;
    this.recordEl = null;
    this.anchor = null;
    this.disposed = true;
  }

  get activeAnchor(): Element | null { return this.anchor; }
  get pendingShowAnchor(): Element | null { return this.pendingAnchor; }
  get metrics(): StatisticsTooltipMetrics { return { ...this.counters }; }

  private ensureTooltip(): void {
    if (this.tooltip) return;
    this.tooltip = this.environment.createTooltip();
    this.tooltip.hidden = true;
    this.titleEl = this.tooltip.createDiv({ cls: "is-title" });
    this.progressEl = this.tooltip.createDiv({ cls: "is-primary" });
    this.recordEl = this.tooltip.createDiv({ cls: "is-record" });
    this.counters.createCount++;
  }

  private positionAt(anchor: Element): void {
    const rect = anchor.getBoundingClientRect();
    const viewport = this.environment.viewport();
    const below = rect.bottom <= viewport.height / 2;
    const alignLeft = rect.left + rect.width / 2 <= viewport.width / 2;
    this.tooltip!.style.top = below ? `${Math.max(8, rect.bottom + 8)}px` : "";
    this.tooltip!.style.bottom = below ? "" : `${Math.max(8, viewport.height - rect.top + 8)}px`;
    this.tooltip!.style.left = alignLeft ? `${Math.max(8, rect.left)}px` : "";
    this.tooltip!.style.right = alignLeft ? "" : `${Math.max(8, viewport.width - rect.right)}px`;
    this.counters.positionUpdateCount++;
  }

  private conceal(): void {
    if (this.tooltip) this.tooltip.hidden = true;
    this.anchor = null;
  }

  private valid(anchor: Element): boolean {
    return !this.disposed && this.owner.isConnected && anchor.isConnected;
  }

  private cancelPending(): void {
    if (this.showTimer) this.environment.clearTimer(this.showTimer);
    this.showTimer = 0;
    this.pendingAnchor = null;
    this.pendingContent = null;
  }
}

export function bindStatisticsTooltip(controller: StatisticsTooltipController, target: Element, content: StatisticsMonthTooltip): void {
  target.addEventListener("pointerenter", () => controller.scheduleShow(target, content));
  target.addEventListener("pointerleave", () => controller.leave(target));
  target.addEventListener("focus", () => controller.show(target, content));
  target.addEventListener("blur", () => controller.hide(target));
}
