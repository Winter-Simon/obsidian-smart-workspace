import {
  FOCUS_REWARD_ROOT,
  type FocusRewardAdapter,
  type FocusRewardUsageSummary
} from "./rewards";
import type { DataAdapter } from "obsidian";
import { inheritSharedMachineOrigin, readSyncedMachineStore, sharedMachineJournalEnabled, writeSyncedMachineStore } from "../data/machine-sync-store";

export const COLLECTION_ECONOMY_PATH = FOCUS_REWARD_ROOT + "/collection-economy.json";
export const COLLECTION_FOUNDING_GRANT_TOMATOES = 8;

export const PHYSICS_DISTRICTS = [
  "classical",
  "electromagnetism",
  "thermo-stat",
  "relativity",
  "quantum",
  "condensed-matter",
  "particle-field",
  "mathematical-physics"
] as const;

export type PhysicsDistrict = typeof PHYSICS_DISTRICTS[number];
export type CollectionBoxType = "general" | "district";

export const COLLECTION_BOX_COST: Record<CollectionBoxType, number> = {
  general: 2,
  district: 3
};

export interface CollectionGrantTransaction {
  schemaVersion: 1;
  id: string;
  kind: "grant";
  reason: "founding";
  tomatoes: number;
  createdAt: number;
}

export interface CollectionSpendTransaction {
  schemaVersion: 1;
  id: string;
  kind: "spend";
  reason: "box-purchase";
  tomatoes: number;
  createdAt: number;
  requestId: string;
  boxId: string;
  boxType: CollectionBoxType;
  district?: PhysicsDistrict;
}

export type CollectionEconomyTransaction = CollectionGrantTransaction | CollectionSpendTransaction;

export interface CollectionBoxInventoryItem {
  schemaVersion: 1;
  id: string;
  type: CollectionBoxType;
  district?: PhysicsDistrict;
  acquiredAt: number;
  sourceTransactionId: string;
  status: "unopened";
}

export interface CollectionEconomyFile {
  schemaVersion: 1;
  activatedAt: number;
  foundingGrantIssuedAt: number;
  transactions: CollectionEconomyTransaction[];
  boxes: CollectionBoxInventoryItem[];
}

export interface CollectionRewardSnapshot {
  activatedAt: number;
  foundingGrantTomatoes: number;
  focusEarnedTomatoes: number;
  focusRevokedTomatoes: number;
  spentTomatoes: number;
  totalIncomeTomatoes: number;
  balance: number;
  debt: number;
  unopenedGeneralBoxes: number;
  unopenedDistrictBoxes: number;
  unopenedBoxes: number;
  districtBoxes: Partial<Record<PhysicsDistrict, number>>;
}

export interface CollectionPurchaseInput {
  requestId: string;
  type: CollectionBoxType;
  district?: PhysicsDistrict;
}

export interface CollectionPurchaseResult {
  status: "success" | "blocked" | "duplicate";
  reason?: "insufficient-balance";
  box?: CollectionBoxInventoryItem;
  snapshot: CollectionRewardSnapshot;
}

export interface CollectionRewardWorkspace {
  snapshot: CollectionRewardSnapshot;
  boxes: CollectionBoxInventoryItem[];
}

export interface CollectionActivationResult {
  created: boolean;
  state: CollectionEconomyFile;
}

export function isPhysicsDistrict(value: unknown): value is PhysicsDistrict {
  return typeof value === "string" && (PHYSICS_DISTRICTS as readonly string[]).includes(value);
}

export function buildCollectionRewardSnapshot(
  state: CollectionEconomyFile,
  rewards: FocusRewardUsageSummary
): CollectionRewardSnapshot {
  const grant = state.transactions
    .filter((item): item is CollectionGrantTransaction => item.kind === "grant")
    .reduce((sum, item) => sum + item.tomatoes, 0);
  const spent = state.transactions
    .filter((item): item is CollectionSpendTransaction => item.kind === "spend")
    .reduce((sum, item) => sum + item.tomatoes, 0);
  const rawBalance = rewards.balance + grant - spent;
  const districtBoxes: Partial<Record<PhysicsDistrict, number>> = {};
  let general = 0;
  let district = 0;
  for (const box of state.boxes) {
    if (box.status !== "unopened") continue;
    if (box.type === "general") general++;
    else {
      district++;
      if (box.district) districtBoxes[box.district] = (districtBoxes[box.district] ?? 0) + 1;
    }
  }
  return {
    activatedAt: state.activatedAt,
    foundingGrantTomatoes: grant,
    focusEarnedTomatoes: rewards.earnedTomatoes,
    focusRevokedTomatoes: rewards.revokedTomatoes,
    spentTomatoes: spent,
    totalIncomeTomatoes: rewards.earnedTomatoes + grant,
    balance: Math.max(0, rawBalance),
    debt: Math.max(0, -rawBalance),
    unopenedGeneralBoxes: general,
    unopenedDistrictBoxes: district,
    unopenedBoxes: general + district,
    districtBoxes
  };
}

/**
 * Atomic v0.1 economy state. Focus income stays in FocusRewardStore; this file
 * owns only activation, the one-time founding grant, spending and unopened
 * box inventory. One file keeps purchase + inventory creation crash-safe.
 */
export class CollectionEconomyStore {
  private readonly adapter: FocusRewardAdapter;
  private readonly now: () => number;

  constructor(adapter: FocusRewardAdapter, now: () => number = () => Date.now()) {
    this.adapter = adapter;
    this.now = now;
  }

  private async legacyState(): Promise<CollectionEconomyFile> {
    if (!await this.adapter.exists(COLLECTION_ECONOMY_PATH)) {
      return { schemaVersion: 1, activatedAt: 0, foundingGrantIssuedAt: 0, transactions: [], boxes: [] };
    }
    const parsed = JSON.parse(await this.adapter.read(COLLECTION_ECONOMY_PATH)) as CollectionEconomyFile;
    validateCollectionEconomy(parsed);
    return parsed;
  }
  private async projectedState(): Promise<CollectionEconomyFile> {
    return readSyncedMachineStore(this.adapter as unknown as DataAdapter,
      COLLECTION_ECONOMY_PATH, await this.legacyState());
  }
  async state(): Promise<CollectionEconomyFile | null> {
    const projected = await this.projectedState();
    if (!projected.activatedAt) return null;
    validateCollectionEconomy(projected);
    return inheritSharedMachineOrigin(projected, cloneState(projected));
  }

  async activate(at = this.now()): Promise<CollectionActivationResult> {
    const existing = await this.state();
    if (existing) return { created: false, state: existing };
    const value: CollectionEconomyFile = {
      schemaVersion: 1,
      activatedAt: at,
      foundingGrantIssuedAt: at,
      transactions: [{
        schemaVersion: 1,
        id: "grant:founding",
        kind: "grant",
        reason: "founding",
        tomatoes: COLLECTION_FOUNDING_GRANT_TOMATOES,
        createdAt: at
      }],
      boxes: []
    };
    await this.write(value, await this.projectedState());
    return { created: true, state: cloneState(value) };
  }

  async snapshot(rewards: FocusRewardUsageSummary): Promise<CollectionRewardSnapshot | null> {
    const state = await this.state();
    return state ? buildCollectionRewardSnapshot(state, rewards) : null;
  }

  async workspace(rewards: FocusRewardUsageSummary): Promise<CollectionRewardWorkspace | null> {
    const state = await this.state();
    if (!state) return null;
    return {
      snapshot: buildCollectionRewardSnapshot(state, rewards),
      boxes: state.boxes.map((box) => ({ ...box }))
    };
  }

  async purchaseBox(
    rewards: FocusRewardUsageSummary,
    input: CollectionPurchaseInput,
    at = this.now()
  ): Promise<CollectionPurchaseResult> {
    const state = await this.state();
    if (!state) throw new Error("馆藏奖励尚未激活。");
    validatePurchaseInput(input);

    const prior = state.transactions.find(
      (item): item is CollectionSpendTransaction => item.kind === "spend" && item.requestId === input.requestId
    );
    if (prior) {
      const box = state.boxes.find((item) => item.id === prior.boxId);
      return { status: "duplicate", box: box ? { ...box } : undefined, snapshot: buildCollectionRewardSnapshot(state, rewards) };
    }

    const before = buildCollectionRewardSnapshot(state, rewards);
    const cost = COLLECTION_BOX_COST[input.type];
    if (before.balance < cost) return { status: "blocked", reason: "insufficient-balance", snapshot: before };

    const transactionId = "spend:" + input.requestId;
    const boxId = "box:" + input.requestId;
    const transaction: CollectionSpendTransaction = {
      schemaVersion: 1,
      id: transactionId,
      kind: "spend",
      reason: "box-purchase",
      tomatoes: cost,
      createdAt: at,
      requestId: input.requestId,
      boxId,
      boxType: input.type,
      ...(input.type === "district" ? { district: input.district! } : {})
    };
    const box: CollectionBoxInventoryItem = {
      schemaVersion: 1,
      id: boxId,
      type: input.type,
      ...(input.type === "district" ? { district: input.district! } : {}),
      acquiredAt: at,
      sourceTransactionId: transactionId,
      status: "unopened"
    };

    const next: CollectionEconomyFile = {
      ...state,
      transactions: [...state.transactions, transaction],
      boxes: [...state.boxes, box]
    };
    await this.write(next, state);
    return { status: "success", box: { ...box }, snapshot: buildCollectionRewardSnapshot(next, rewards) };
  }

  private async write(value: CollectionEconomyFile, observed?: CollectionEconomyFile): Promise<void> {
    const adapter = this.adapter as unknown as DataAdapter;
    if (sharedMachineJournalEnabled(adapter)) {
      const source = observed ?? await this.projectedState();
      await writeSyncedMachineStore(adapter, COLLECTION_ECONOMY_PATH,
        inheritSharedMachineOrigin(source, value), () => this.legacyState());
      return;
    }
    for (const folder of [".smart-workspace", FOCUS_REWARD_ROOT]) {
      if (!await this.adapter.exists(folder)) await this.adapter.mkdir(folder);
    }
    await this.adapter.write(COLLECTION_ECONOMY_PATH, JSON.stringify(value, null, 2));
  }
}

function validatePurchaseInput(input: CollectionPurchaseInput): void {
  if (!input || typeof input.requestId !== "string" || !/^[a-z0-9:_-]{1,128}$/i.test(input.requestId)) {
    throw new Error("无效馆藏兑换请求。");
  }
  if (input.type !== "general" && input.type !== "district") throw new Error("当前盒型不可兑换。");
  if (input.type === "district" && !isPhysicsDistrict(input.district)) throw new Error("请选择有效馆区。");
  if (input.type === "general" && input.district !== undefined) throw new Error("综合发现箱不接受馆区。");
}

function validateCollectionEconomy(value: CollectionEconomyFile): void {
  if (
    !value ||
    value.schemaVersion !== 1 ||
    !Number.isFinite(value.activatedAt) ||
    !Number.isFinite(value.foundingGrantIssuedAt) ||
    !Array.isArray(value.transactions) ||
    !Array.isArray(value.boxes)
  ) throw new Error("馆藏奖励经济数据格式异常，请保留文件并检查。");

  const transactionIds = new Set<string>();
  const requestIds = new Set<string>();
  for (const item of value.transactions) {
    if (
      !item ||
      item.schemaVersion !== 1 ||
      typeof item.id !== "string" ||
      !item.id ||
      transactionIds.has(item.id) ||
      !Number.isInteger(item.tomatoes) ||
      item.tomatoes < 1 ||
      !Number.isFinite(item.createdAt)
    ) throw new Error("馆藏奖励经济数据格式异常，请保留文件并检查。");
    transactionIds.add(item.id);
    if (item.kind === "grant") {
      if (item.reason !== "founding") throw new Error("馆藏奖励经济数据格式异常，请保留文件并检查。");
    } else if (item.kind === "spend") {
      if (
        item.reason !== "box-purchase" ||
        typeof item.requestId !== "string" ||
        !item.requestId ||
        requestIds.has(item.requestId) ||
        typeof item.boxId !== "string" ||
        !item.boxId ||
        (item.boxType !== "general" && item.boxType !== "district") ||
        (item.boxType === "district" && !isPhysicsDistrict(item.district)) ||
        (item.boxType === "general" && item.district !== undefined)
      ) throw new Error("馆藏奖励经济数据格式异常，请保留文件并检查。");
      requestIds.add(item.requestId);
    } else throw new Error("馆藏奖励经济数据格式异常，请保留文件并检查。");
  }

  const boxIds = new Set<string>();
  for (const box of value.boxes) {
    if (
      !box ||
      box.schemaVersion !== 1 ||
      typeof box.id !== "string" ||
      !box.id ||
      boxIds.has(box.id) ||
      (box.type !== "general" && box.type !== "district") ||
      (box.type === "district" && !isPhysicsDistrict(box.district)) ||
      (box.type === "general" && box.district !== undefined) ||
      !Number.isFinite(box.acquiredAt) ||
      typeof box.sourceTransactionId !== "string" ||
      !box.sourceTransactionId ||
      box.status !== "unopened"
    ) throw new Error("馆藏奖励经济数据格式异常，请保留文件并检查。");
    boxIds.add(box.id);
  }
}

function cloneState(value: CollectionEconomyFile): CollectionEconomyFile {
  return {
    ...value,
    transactions: value.transactions.map((item) => ({ ...item })),
    boxes: value.boxes.map((item) => ({ ...item }))
  };
}
