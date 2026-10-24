import assert from "node:assert/strict";
import test from "node:test";
import {
  COLLECTION_ECONOMY_PATH,
  COLLECTION_FOUNDING_GRANT_TOMATOES,
  CollectionEconomyStore,
  buildCollectionRewardSnapshot
} from "../src/focus/collection-economy.ts";
import type { FocusRewardUsageSummary } from "../src/focus/rewards.ts";

class MemoryAdapter {
  files = new Map<string, string>();
  folders = new Set<string>();
  async exists(path: string) { return this.files.has(path) || this.folders.has(path); }
  async read(path: string) {
    const value = this.files.get(path);
    if (value === undefined) throw new Error("missing");
    return value;
  }
  async write(path: string, value: string) { this.files.set(path, value); }
  async mkdir(path: string) { this.folders.add(path); }
}

const rewards = (balance: number, earned = balance, revoked = 0): FocusRewardUsageSummary => ({
  earnedTomatoes: earned,
  revokedTomatoes: revoked,
  balance,
  creditEvents: earned > 0 ? 1 : 0,
  revokeEvents: revoked > 0 ? 1 : 0,
  creditsByAmount: { 1: 0, 2: 0, 3: 0 }
});

test("first activation is atomic and founding grant is issued exactly once", async () => {
  const adapter = new MemoryAdapter();
  const store = new CollectionEconomyStore(adapter, () => 1000);
  const first = await store.activate();
  assert.equal(first.created, true);
  assert.equal(first.state.activatedAt, 1000);
  assert.equal(first.state.transactions.length, 1);
  assert.equal(first.state.transactions[0].kind, "grant");
  assert.equal(first.state.transactions[0].tomatoes, COLLECTION_FOUNDING_GRANT_TOMATOES);
  const second = await store.activate(2000);
  assert.equal(second.created, false);
  assert.equal(second.state.activatedAt, 1000);
  assert.equal(second.state.transactions.length, 1);
  assert.ok(adapter.files.has(COLLECTION_ECONOMY_PATH));
});

test("general and district purchases spend tomatoes and create unopened boxes", async () => {
  const adapter = new MemoryAdapter();
  const store = new CollectionEconomyStore(adapter);
  await store.activate(1000);

  const general = await store.purchaseBox(rewards(5), { requestId: "req-general", type: "general" }, 1100);
  assert.equal(general.status, "success");
  assert.equal(general.snapshot.balance, 11);
  assert.equal(general.snapshot.unopenedGeneralBoxes, 1);

  const district = await store.purchaseBox(rewards(5), { requestId: "req-quantum", type: "district", district: "quantum" }, 1200);
  assert.equal(district.status, "success");
  assert.equal(district.snapshot.balance, 8);
  assert.equal(district.snapshot.unopenedDistrictBoxes, 1);
  assert.equal(district.snapshot.districtBoxes.quantum, 1);
});

test("purchase request is idempotent and insufficient balance is blocked", async () => {
  const adapter = new MemoryAdapter();
  const store = new CollectionEconomyStore(adapter);
  await store.activate(1000);

  const first = await store.purchaseBox(rewards(0), { requestId: "same", type: "general" }, 1100);
  assert.equal(first.status, "success", "founding grant should fund the first box");
  const duplicate = await store.purchaseBox(rewards(0), { requestId: "same", type: "general" }, 1200);
  assert.equal(duplicate.status, "duplicate");
  assert.equal(duplicate.snapshot.unopenedBoxes, 1);

  await store.purchaseBox(rewards(0), { requestId: "two", type: "district", district: "quantum" }, 1300);
  await store.purchaseBox(rewards(0), { requestId: "three", type: "district", district: "relativity" }, 1400);
  const blocked = await store.purchaseBox(rewards(0), { requestId: "four", type: "general" }, 1500);
  assert.equal(blocked.status, "blocked");
  assert.equal(blocked.reason, "insufficient-balance");
  assert.equal(blocked.snapshot.balance, 0);
});

test("district purchase rejects unknown district and general cannot carry district", async () => {
  const adapter = new MemoryAdapter();
  const store = new CollectionEconomyStore(adapter);
  await store.activate(1000);
  await assert.rejects(
    () => store.purchaseBox(rewards(0), { requestId: "bad", type: "district", district: "unknown" as never }),
    /有效馆区/
  );
  await assert.rejects(
    () => store.purchaseBox(rewards(0), { requestId: "bad-general", type: "general", district: "quantum" }),
    /不接受馆区/
  );
});

test("revoked Focus income never exposes a negative wallet balance and becomes debt", async () => {
  const adapter = new MemoryAdapter();
  const store = new CollectionEconomyStore(adapter);
  const activation = await store.activate(1000);
  const before = buildCollectionRewardSnapshot(activation.state, rewards(3, 3, 0));
  assert.equal(before.balance, 11);
  await store.purchaseBox(rewards(3, 3, 0), { requestId: "spend", type: "district", district: "quantum" }, 1100);
  const state = (await store.state())!;
  const after = buildCollectionRewardSnapshot(state, rewards(-5, 3, 8));
  assert.equal(after.balance, 0);
  assert.equal(after.debt, 0, "founding grant still covers the spend and revocation");

  const deepDebt = buildCollectionRewardSnapshot(state, rewards(-20, 3, 23));
  assert.equal(deepDebt.balance, 0);
  assert.equal(deepDebt.debt, 15);
});
