import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("retired Collection preserves legacy configuration without exposing or activating rewards", () => {
  const model = read("src/settings/model.ts");
  const settings = read("src/settings/tab.ts");
  const main = read("src/main.ts");
  const coordinator = read("src/focus/coordinator.ts");
  assert.match(model, /focusCollectionRewardsEnabled: false/);
  assert.doesNotMatch(settings, /物理馆藏奖励（实验）|setFocusCollectionRewardsEnabled\(value\)/);
  assert.match(main, /focusRewardsEnabled: \(\) => false/);
  assert.match(coordinator, /reconcile\(await this\.store\.history\(\), Date\.now\(\), activation\.state\.activatedAt\)/);
});

test("Collection UI and purchase entrypoints are absent; legacy rewards remain independently recoverable", () => {
  const coordinator = read("src/focus/coordinator.ts");
  const main = read("src/main.ts");
  const header = read("src/render/header.ts");
  const homepage = read("src/render/homepage.ts");
  const settings = read("src/settings/presentation.ts");
  const journey = read("src/render/journey.ts");
  const statistics = read("src/render/statistics.ts");
  assert.match(coordinator, /event: "collection-reward-activation"/);
  assert.match(coordinator, /event: "collection-founding-grant"/);
  assert.match(coordinator, /event: "collection-box-purchase"/);
  assert.match(coordinator, /target: district \?\? "all"/);
  assert.match(coordinator, /durationMs: performance\.now\(\) - startedAt/);
  const traceCalls = [...coordinator.matchAll(/this\.host\.trace\(\{([\s\S]*?)\}\);/g)].map((match) => match[1] ?? "").join("\n");
  assert.doesNotMatch(traceCalls, /session\.subject|session\.note|subject\s*:|note\s*:/);
  assert.doesNotMatch(header, /id: "collection"|collectionGate/);
  assert.match(main, /CollectionTab = "exchange" \| "warehouse" \| "collection"/);
  assert.doesNotMatch(main, /event: "collection-view-open"|async purchaseCollectionBox|async collectionRewardWorkspace/);
  assert.doesNotMatch(homepage, /renderCollectionWorkspace/);
  assert.match(settings, /focusCollectionRewardsEnabled: managed\(/);
  assert.equal(requireCollectionViewRemoved(), true);
  assert.doesNotMatch(journey, /物理馆藏|purchaseCollectionBox/);
  assert.doesNotMatch(statistics, /馆藏奖励|兑换综合发现箱|兑换馆区研究箱/);
  assert.doesNotMatch(read("src/focus/desktop-float.ts"), /collection|馆藏奖励|focusCollectionRewardsEnabled/);
});

test("remaining dormant collection ledger helpers never trigger expensive full refresh", () => {
  const coordinator = read("src/focus/coordinator.ts");
  const main = read("src/main.ts");
  const purchaseBody = coordinator.match(/async purchaseRewardBox[\s\S]*?\n  }\n\n  async showDesktop/)?.[0] ?? "";
  assert.doesNotMatch(purchaseBody, /syncRewardsFromHistory\(/);
  const workspaceBody = coordinator.match(/async rewardWorkspace[\s\S]*?\n  }\n\n  async purchaseRewardBox/)?.[0] ?? "";
  assert.doesNotMatch(workspaceBody, /syncRewardsFromHistory\(/);
  assert.doesNotMatch(main, /async purchaseCollectionBox|async setFocusCollectionRewardsEnabled/);
});

function requireCollectionViewRemoved(): boolean {
  return !existsSync(new URL("../src/render/collection.ts", import.meta.url));
}

test("v0.1 remains a box inventory economy without physics asset or draw coupling", () => {
  const economy = read("src/focus/collection-economy.ts");
  const main = read("src/main.ts");
  assert.match(economy, /status: "unopened"/);
  assert.match(economy, /general: 2/);
  assert.match(economy, /district: 3/);
  assert.doesNotMatch(economy, /smart-workspace-physics|collectible draw|voucher/i);
  assert.doesNotMatch(main, /smart-workspace-physics/);
});
