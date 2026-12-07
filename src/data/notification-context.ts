export interface NotificationWindowContext {
  wasMinimized: boolean;
  wasFocused: boolean;
}

interface ContextEntry {
  context: NotificationWindowContext;
  expiresAt: number;
  timer: ReturnType<typeof setTimeout>;
}

export interface NotificationContextBridgeOptions {
  ttlMs?: number;
  now?: () => number;
  token?: () => string;
  schedule?: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>;
  cancel?: (timer: ReturnType<typeof setTimeout>) => void;
}

export function notificationRestoreAction(context?: NotificationWindowContext | null): "none" | "minimize" | "blur" {
  if (!context) return "none";
  if (context.wasMinimized) return "minimize";
  return context.wasFocused ? "none" : "blur";
}

/** Runtime-only, single-use handoff for native protocol activations. Nothing is persisted. */
export class NotificationContextBridge {
  private readonly entries = new Map<string, ContextEntry>();
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly token: () => string;
  private readonly schedule: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>;
  private readonly cancel: (timer: ReturnType<typeof setTimeout>) => void;

  constructor(options: NotificationContextBridgeOptions = {}) {
    this.ttlMs = options.ttlMs ?? 10 * 60_000;
    this.now = options.now ?? Date.now;
    this.token = options.token ?? (() => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
    this.schedule = options.schedule ?? ((callback, delay) => setTimeout(callback, delay));
    this.cancel = options.cancel ?? ((timer) => clearTimeout(timer));
  }

  capture(context: NotificationWindowContext): string {
    this.prune();
    let token = this.token();
    while (!token || this.entries.has(token)) token = this.token();
    const expiresAt = this.now() + this.ttlMs;
    const timer = this.schedule(() => this.discard(token), this.ttlMs);
    this.entries.set(token, { context: { ...context }, expiresAt, timer });
    return token;
  }

  consume(token: string): NotificationWindowContext | undefined {
    this.prune();
    const entry = this.entries.get(token);
    if (!entry) return undefined;
    this.cancel(entry.timer);
    this.entries.delete(token);
    return { ...entry.context };
  }

  discard(token: string): void {
    const entry = this.entries.get(token);
    if (!entry) return;
    this.cancel(entry.timer);
    this.entries.delete(token);
  }

  clear(): void {
    this.entries.forEach((entry) => this.cancel(entry.timer));
    this.entries.clear();
  }

  get size(): number { return this.entries.size; }

  private prune(): void {
    const now = this.now();
    this.entries.forEach((entry, token) => {
      if (entry.expiresAt <= now) this.discard(token);
    });
  }
}
