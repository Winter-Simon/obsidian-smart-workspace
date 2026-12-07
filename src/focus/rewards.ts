import type { FocusSession } from "./types";
import type { DataAdapter } from "obsidian";
import { inheritSharedMachineOrigin, readSyncedMachineStore, sharedMachineJournalEnabled, writeSyncedMachineStore } from "../data/machine-sync-store";

export const FOCUS_REWARD_ROOT = ".smart-workspace/rewards";
export const FOCUS_REWARD_LEDGER_PATH = FOCUS_REWARD_ROOT + "/focus-tomatoes.json";
export const FOCUS_REWARD_POLICY_VERSION = "focus-tomato-v1";

export type FocusRewardLedgerKind = "credit" | "revoke";

export interface FocusRewardLedgerEntry {
  schemaVersion: 1;
  id: string;
  kind: FocusRewardLedgerKind;
  sessionId: string;
  tomatoes: number;
  policyVersion: string;
  createdAt: number;
}

export interface FocusRewardLedgerFile {
  schemaVersion: 1;
  entries: FocusRewardLedgerEntry[];
}

export interface FocusRewardUsageSummary {
  earnedTomatoes: number;
  revokedTomatoes: number;
  balance: number;
  creditEvents: number;
  revokeEvents: number;
  creditsByAmount: Record<1 | 2 | 3, number>;
}

export interface FocusRewardAdapter {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, content: string): Promise<void>;
  mkdir(path: string): Promise<void>;
}

/**
 * v1 economy:
 * < 25m => 0
 * 25–39m => 1
 * 40–69m => 2
 * 70m+ => 3
 *
 * Effective focus seconds already exclude breaks and pauses. The cap keeps one
 * unusually long session from exhausting the collection economy.
 */
export function focusTomatoesForEffectiveSeconds(seconds: number): number {
  const value = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  if (value < 25 * 60) return 0;
  if (value < 40 * 60) return 1;
  if (value < 70 * 60) return 2;
  return 3;
}

export function focusTomatoesForSession(session: FocusSession): number {
  if (session.status !== "completed") return 0;
  return focusTomatoesForEffectiveSeconds(session.effectiveFocusSeconds);
}

export function summarizeFocusRewardLedger(entries: readonly FocusRewardLedgerEntry[]): FocusRewardUsageSummary {
  let earnedTomatoes = 0;
  let revokedTomatoes = 0;
  let creditEvents = 0;
  let revokeEvents = 0;
  const creditsByAmount: Record<1 | 2 | 3, number> = { 1: 0, 2: 0, 3: 0 };

  for (const entry of entries) {
    if (entry.kind === "credit") {
      earnedTomatoes += entry.tomatoes;
      creditEvents++;
      if (entry.tomatoes === 1 || entry.tomatoes === 2 || entry.tomatoes === 3) creditsByAmount[entry.tomatoes]++;
    } else {
      revokedTomatoes += entry.tomatoes;
      revokeEvents++;
    }
  }

  return {
    earnedTomatoes,
    revokedTomatoes,
    balance: earnedTomatoes - revokedTomatoes,
    creditEvents,
    revokeEvents,
    creditsByAmount
  };
}

/**
 * Durable derived ledger. FocusSession remains the owner of time/session facts;
 * this file stores only reward consequences keyed by the immutable session id.
 */
export class FocusRewardStore {
  private readonly adapter: FocusRewardAdapter;

  constructor(adapter: FocusRewardAdapter) {
    this.adapter = adapter;
  }

  private async legacyLedger(): Promise<FocusRewardLedgerFile> {
    if (!await this.adapter.exists(FOCUS_REWARD_LEDGER_PATH))
      return { schemaVersion: 1, entries: [] };
    const parsed = JSON.parse(await this.adapter.read(FOCUS_REWARD_LEDGER_PATH)) as FocusRewardLedgerFile;
    validateLedger(parsed);
    return parsed;
  }
  async entries(): Promise<FocusRewardLedgerEntry[]> {
    const ledger = await readSyncedMachineStore(this.adapter as unknown as DataAdapter,
      FOCUS_REWARD_LEDGER_PATH, await this.legacyLedger());
    validateLedger(ledger);
    return inheritSharedMachineOrigin(ledger, ledger.entries.map(entry => ({ ...entry })));
  }

  async summary(): Promise<FocusRewardUsageSummary> {
    return summarizeFocusRewardLedger(await this.entries());
  }

  /**
   * Reconcile reward consequences against completed Focus history.
   * - a session can earn at most one credit entry;
   * - deleting/discarding the source Focus session creates one matching revoke;
   * - retries and restarts are idempotent.
   */
  async reconcile(sessions: readonly FocusSession[], now = Date.now(), minimumEndedAt = 0): Promise<FocusRewardLedgerEntry[]> {
    const existing = await this.entries();
    const completed = new Map(
      sessions
        .filter((session) => session.status === "completed" && session.endedAt !== null && session.endedAt >= minimumEndedAt)
        .map((session) => [session.id, session] as const)
    );
    const credited = new Set(existing.filter((entry) => entry.kind === "credit").map((entry) => entry.sessionId));
    const revoked = new Set(existing.filter((entry) => entry.kind === "revoke").map((entry) => entry.sessionId));
    const additions: FocusRewardLedgerEntry[] = [];

    for (const session of completed.values()) {
      if (credited.has(session.id)) continue;
      const tomatoes = focusTomatoesForSession(session);
      if (tomatoes <= 0) continue;
      const entry: FocusRewardLedgerEntry = {
        schemaVersion: 1,
        id: "focus-credit:" + session.id,
        kind: "credit",
        sessionId: session.id,
        tomatoes,
        policyVersion: FOCUS_REWARD_POLICY_VERSION,
        createdAt: Number.isFinite(session.endedAt) ? session.endedAt! : now
      };
      additions.push(entry);
      credited.add(session.id);
    }

    for (const credit of existing) {
      if (credit.kind !== "credit" || completed.has(credit.sessionId) || revoked.has(credit.sessionId)) continue;
      additions.push({
        schemaVersion: 1,
        id: "focus-revoke:" + credit.sessionId,
        kind: "revoke",
        sessionId: credit.sessionId,
        tomatoes: credit.tomatoes,
        policyVersion: credit.policyVersion,
        createdAt: now
      });
      revoked.add(credit.sessionId);
    }

    if (additions.length > 0) await this.write([...existing, ...additions], existing);
    return additions.map((entry) => ({ ...entry }));
  }

  private async write(entries: FocusRewardLedgerEntry[], source?: FocusRewardLedgerEntry[]): Promise<void> {
    const adapter = this.adapter as unknown as DataAdapter;
    if (sharedMachineJournalEnabled(adapter)) {
      const from = source ?? await this.entries();
      await writeSyncedMachineStore(adapter, FOCUS_REWARD_LEDGER_PATH,
        inheritSharedMachineOrigin(from, { schemaVersion: 1 as const, entries }), () => this.legacyLedger());
      return;
    }
    for (const folder of [".smart-workspace", FOCUS_REWARD_ROOT]) {
      if (!await this.adapter.exists(folder)) await this.adapter.mkdir(folder);
    }
    const value: FocusRewardLedgerFile = { schemaVersion: 1, entries };
    await this.adapter.write(FOCUS_REWARD_LEDGER_PATH, JSON.stringify(value, null, 2));
  }
}

function validateLedger(value: FocusRewardLedgerFile): void {
  if (!value || value.schemaVersion !== 1 || !Array.isArray(value.entries)) {
    throw new Error("专注奖励账本格式异常，请保留文件并检查。");
  }
  const ids = new Set<string>();
  for (const entry of value.entries) {
    if (
      !entry ||
      entry.schemaVersion !== 1 ||
      typeof entry.id !== "string" ||
      !entry.id ||
      ids.has(entry.id) ||
      (entry.kind !== "credit" && entry.kind !== "revoke") ||
      typeof entry.sessionId !== "string" ||
      !entry.sessionId ||
      !Number.isInteger(entry.tomatoes) ||
      entry.tomatoes < 1 ||
      entry.tomatoes > 3 ||
      typeof entry.policyVersion !== "string" ||
      !entry.policyVersion ||
      !Number.isFinite(entry.createdAt)
    ) {
      throw new Error("专注奖励账本格式异常，请保留文件并检查。");
    }
    ids.add(entry.id);
  }
}
