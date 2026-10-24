import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("待结项项目卡明确显示状态并直接提供确认结项入口", () => {
  const source = readFileSync(new URL("../src/render/projects.ts", import.meta.url), "utf8");
  assert.match(source, /project\.lifecycleState === "pending"\) return "待结项"/);
  assert.match(source, /project\.lifecycleState === "pending"[\s\S]*?text: "确认结项"/);
  assert.match(source, /onClick: \(\) => plugin\.confirmProjectCompletion\(project\)/);
  assert.doesNotMatch(source, /renderProjectWeeklyFocusControls|card\.oncontextmenu =/);
  assert.match(source, /sws-project-pending-controls/);
});

test("待结项视觉是轻状态提示而不是另一个大卡片", () => {
  const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(styles, /\.sws-project-card\.is-pending \{[^}]*border-color:/);
  assert.match(styles, /\.sws-project-card\.is-pending \.sws-project-card-countdown \{[^}]*font-weight:\s*650/);
  assert.match(styles, /\.sws-project-pending-controls \{[^}]*grid-column:\s*3;[^}]*grid-row:\s*2/);
  assert.match(styles, /\.sws-project-pending-action \{[^}]*background:/);
});

test("旧自动结项策略不再存在运行时实现，legacy archive 仅保留迁移兼容字段", () => {
  const lifecycle = readFileSync(new URL("../src/data/project-lifecycle.ts", import.meta.url), "utf8");
  const storage = readFileSync(new URL("../src/data/project-storage.ts", import.meta.url), "utf8");
  assert.doesNotMatch(lifecycle, /ProjectCompletionStrategy|shouldAutoCompleteProject|metric-auto|children-all/);
  assert.match(storage, /interface ProjectLegacyArchive[\s\S]*completionStrategy: unknown/);
});
