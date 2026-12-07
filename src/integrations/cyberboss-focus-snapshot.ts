import type { FocusController } from "../focus/controller";

type BridgeFocusStatus = "running" | "paused" | "stopped" | "unknown";
type BridgePhaseKind = "focus" | "break" | "unknown";

export interface CyberbossFocusSnapshot {
  version: 1;
  observedAt: string;
  status: BridgeFocusStatus;
  phaseKind: BridgePhaseKind;
}

interface SnapshotFiles {
  mkdir(path: string, options: { recursive: true }): Promise<string | void>;
  writeFile(path: string, text: string, encoding: "utf8"): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
}

type FocusSource = Pick<FocusController, "lifecycle" | "active">;

export function focusBridgeSnapshot(source: FocusSource, now = new Date()): CyberbossFocusSnapshot {
  const lifecycle = source.lifecycle;
  const active = source.active;
  const status: BridgeFocusStatus = lifecycle === "running" ? "running"
    : lifecycle === "paused" || lifecycle === "awaiting" ? "paused"
    : lifecycle === "idle" || lifecycle === "finishing" ? "stopped"
    : "unknown";
  const kind = active?.phase?.kind;
  const phaseKind: BridgePhaseKind = kind === "focus" ? "focus"
    : kind === "short-break" || kind === "long-break" ? "break" : "unknown";
  return {
    version: 1,
    observedAt: now.toISOString(),
    status,
    phaseKind
  };
}

/** Desktop-only mailbox publisher. Only FocusController owns the underlying state. */
export class CyberbossFocusSnapshotPublisher {
  private readonly file: string;
  private chain: Promise<unknown> = Promise.resolve();
  private readonly files: SnapshotFiles;
  constructor(files: SnapshotFiles, mailboxRoot: string) {
    this.files = files;
    if (!mailboxRoot || !/^[a-zA-Z]:[\\/]|^\//.test(mailboxRoot)) {
      throw new Error("An absolute CyberBoss mailbox root is required");
    }
    this.file = mailboxRoot.replace(/\\/g, "/").replace(/\/$/, "") + "/snapshots/focus.json";
  }

  publish(source: FocusSource, now = new Date()): Promise<CyberbossFocusSnapshot> {
    // Serialize to prevent old completion races from overwriting a newer state.
    const snapshot = focusBridgeSnapshot(source, now);
    const task = this.chain.catch(() => {}).then(async () => {
      const folder = this.file.slice(0, this.file.lastIndexOf("/"));
      await this.files.mkdir(folder, { recursive: true });
      const temp = this.file + ".tmp";
      try {
        await this.files.writeFile(temp, JSON.stringify(snapshot), "utf8");
        await this.files.rename(temp, this.file);
      } catch (error) {
        await this.files.unlink(temp).catch(() => {});
        throw error;
      }
      return snapshot;
    });
    this.chain = task;
    return task;
  }
}
