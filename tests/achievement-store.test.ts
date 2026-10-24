import test from "node:test";
import assert from "node:assert/strict";
import { emptyAchievementMachineStore, parseAchievementMachineStore, serializeAchievementMachineStore } from "../src/data/achievement-store.ts";
import type { AchievementDefinition } from "../src/feedback/achievements/types.ts";

test("achievement machine store preserves user honors and display metadata", () => {
  const honor: AchievementDefinition = {
    id: "achievement-honor-1",
    title: "国赛一等奖",
    description: "用户真正需要保留的荣誉内容",
    category: "custom",
    importance: "landmark",
    kind: "honor",
    achievedAt: "2025-12-06",
    sourcePath: "",
    imagePath: "assets/honor.png",
    builtIn: false,
    archived: false
  };
  const store = emptyAchievementMachineStore();
  store.definitions.push(honor);
  store.imageOverrides["builtin:guard:7"] = "assets/streak.png";
  store.projectDisplayOverrides["project:p1"] = { title: "量子Ⅰ", description: "结项", imagePath: "assets/project.png" };
  store.auditMessages.push("保留审计信息");
  const parsed = parseAchievementMachineStore(serializeAchievementMachineStore(store));
  assert.deepEqual(parsed, store);
});

test("achievement machine store canonicalizes duplicate definition IDs", () => {
  const first: AchievementDefinition = {
    id: "same", title: "旧", description: "", category: "custom", importance: "minor",
    kind: "honor", achievedAt: "2024-01-01", builtIn: false
  };
  const second = { ...first, title: "新" };
  const source = JSON.stringify({
    schemaVersion: 1,
    definitions: [first, second],
    imageOverrides: {},
    projectDisplayOverrides: {},
    auditMessages: []
  });
  const parsed = parseAchievementMachineStore(source);
  assert.equal(parsed.definitions.length, 1);
  assert.equal(parsed.definitions[0]?.title, "新");
});
