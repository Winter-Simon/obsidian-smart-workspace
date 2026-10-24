import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildProposalMarkdown, parseProposalFrontmatter } from "../src/data/proposals.ts";
import {
  loadThoughtMaterials,
  setThoughtMaterialCategory,
  setThoughtMaterialStatus,
  THOUGHT_MATERIAL_STORE_PATH,
  thoughtMaterialSourceKey
} from "../src/data/thought-materials.ts";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

function materialApp() {
  const diaryFile = { path: "日记/2026-10-04.md", basename: "2026-10-04" };
  const diary = [
    "---",
    "日终收卷: false",
    "---",
    "# 1 实录",
    "",
    "# 4 思论",
    "",
    "## 1 AI 辅助学习前先独立建模",
    "先自己构造问题，再调用 AI。",
    "这样更容易发现自己真正不懂的地方。",
    "",
    "## 第二条思论",
    "只是一个观察。",
    ""
  ].join("\n");
  const files = new Map<string, string>([[diaryFile.path, diary]]);
  return {
    files,
    app: {
      vault: {
        getMarkdownFiles: () => [diaryFile],
        cachedRead: async (file: { path: string }) => files.get(file.path) ?? "",
        adapter: {
          exists: async (path: string) => files.has(path),
          read: async (path: string) => files.get(path) ?? "",
          write: async (path: string, value: string) => { files.set(path, value); },
          mkdir: async () => undefined,
          remove: async (path: string) => { files.delete(path); }
        }
      }
    } as never
  };
}

test("daily 思论 stays the source while triage status lives in the review sidecar", async () => {
  const { app, files } = materialApp();
  const settings = { diaryFolder: "日记", thoughtHeadings: ["# 4 思论"] } as never;
  const beforeDiary = files.get("日记/2026-10-04.md");
  const initial = await loadThoughtMaterials(app, settings);

  assert.equal(initial.length, 2);
  const target = initial.find((item) => item.title === "AI 辅助学习前先独立建模");
  assert.ok(target);
  assert.equal(target.status, "待甄别");
  assert.equal(target.date, "2026-10-04");
  assert.match(target.preview.join(" "), /先自己构造问题/);

  assert.equal(target.title, "AI 辅助学习前先独立建模");
  assert.match(target.sourceHeading, /^1 /);

  await setThoughtMaterialStatus(app, target.sourceKey, "留存", "", "2026-10-04T10:00:00.000Z");
  await setThoughtMaterialCategory(app, target.sourceKey, "方法", "2026-10-04T10:01:00.000Z");
  const updated = await loadThoughtMaterials(app, settings);
  const retained = updated.find((item) => item.sourceKey === target.sourceKey);

  assert.equal(retained?.status, "留存");
  assert.equal(retained?.category, "方法");
  assert.equal(files.get("日记/2026-10-04.md"), beforeDiary);
  assert.ok(files.has(THOUGHT_MATERIAL_STORE_PATH));
});

test("material category is independent from triage status and survives status changes", async () => {
  const { app } = materialApp();
  const settings = { diaryFolder: "日记", thoughtHeadings: ["# 4 思论"] } as never;
  const initial = await loadThoughtMaterials(app, settings);
  const target = initial[0];
  assert.ok(target);

  await setThoughtMaterialCategory(app, target.sourceKey, "观察", "2026-10-06T10:00:00.000Z");
  let loaded = await loadThoughtMaterials(app, settings);
  assert.equal(loaded.find((item) => item.sourceKey === target.sourceKey)?.status, "留存");
  assert.equal(loaded.find((item) => item.sourceKey === target.sourceKey)?.category, "观察");

  await setThoughtMaterialStatus(app, target.sourceKey, "待甄别", "", "2026-10-06T10:01:00.000Z");
  loaded = await loadThoughtMaterials(app, settings);
  assert.equal(loaded.find((item) => item.sourceKey === target.sourceKey)?.status, "待甄别");
  assert.equal(loaded.find((item) => item.sourceKey === target.sourceKey)?.category, "观察");

  await setThoughtMaterialCategory(app, target.sourceKey, "方法", "2026-10-06T10:02:00.000Z");
  loaded = await loadThoughtMaterials(app, settings);
  assert.equal(loaded.find((item) => item.sourceKey === target.sourceKey)?.status, "待甄别");
  assert.equal(loaded.find((item) => item.sourceKey === target.sourceKey)?.category, "方法");
});

test("legacy triage statuses migrate in memory to retain/discard without touching source notes", async () => {
  const { app, files } = materialApp();
  files.set(THOUGHT_MATERIAL_STORE_PATH, JSON.stringify({
    schemaVersion: 1,
    records: {
      [thoughtMaterialSourceKey("日记/2026-10-04.md", "1 AI 辅助学习前先独立建模", 1)]: {
        sourceKey: thoughtMaterialSourceKey("日记/2026-10-04.md", "1 AI 辅助学习前先独立建模", 1),
        status: "酝酿中",
        updatedAt: "2026-10-04T09:00:00.000Z"
      },
      [thoughtMaterialSourceKey("日记/2026-10-04.md", "第二条思论", 1)]: {
        sourceKey: thoughtMaterialSourceKey("日记/2026-10-04.md", "第二条思论", 1),
        status: "不立案",
        updatedAt: "2026-10-04T09:00:00.000Z"
      }
    }
  }));
  const loaded = await loadThoughtMaterials(app, { diaryFolder: "日记", thoughtHeadings: ["# 4 思论"] } as never);
  assert.equal(loaded.find((item) => item.title === "AI 辅助学习前先独立建模")?.status, "留存");
  assert.equal(loaded.find((item) => item.title === "第二条思论")?.status, "舍弃");
});

test("thought material identity distinguishes repeated headings without writing IDs into diary", () => {
  assert.notEqual(
    thoughtMaterialSourceKey("日记/2026-10-04.md", "同名思论", 1),
    thoughtMaterialSourceKey("日记/2026-10-04.md", "同名思论", 2)
  );
});

test("minimal proposal markdown owns the proposal while preserving a readable source link", () => {
  const markdown = buildProposalMarkdown({
    title: "建立 AI 辅助学习前的独立建模阶段",
    body: "先独立建模十五分钟，再调用 AI。",
    sourceLink: "[[日记/2026-10-04#AI 辅助学习前先独立建模]]"
  }, "2026-10-04", "proposal-test");

  assert.match(markdown, /类型: 议案/);
  assert.match(markdown, /议案ID: proposal-test/);
  assert.match(markdown, /状态: 待议/);
  assert.match(markdown, /# 主张/);
  assert.match(markdown, /## 来源素材/);
  assert.match(markdown, /AI 辅助学习前先独立建模/);

  const parsed = parseProposalFrontmatter({
    类型: "议案",
    议案ID: "proposal-test",
    状态: "待议",
    标题: "建立 AI 辅助学习前的独立建模阶段",
    提出日期: "2026-10-04",
    来源素材: ["[[日记/2026-10-04#AI 辅助学习前先独立建模]]"]
  }, { path: "议案/测试.md", basename: "测试" } as never, "# 主张\n\n内容");

  assert.equal(parsed?.status, "待议");
  assert.equal(parsed?.sourceMaterials.length, 1);
});

test("promotion creates proposal before marking material as established", () => {
  const main = source("../src/main.ts");
  const start = main.indexOf("async promoteThoughtMaterial");
  const end = main.indexOf("\n  openOpinionCreate", start);
  const method = main.slice(start, end);
  const createIndex = method.indexOf("await createProposalFromMaterial");
  const statusIndex = method.indexOf('await setThoughtMaterialStatus(this.app, material.sourceKey, "已立案"');
  assert.ok(createIndex >= 0);
  assert.ok(statusIndex > createIndex);
});

test("review material UI uses destination triage and hides thought ordinals", () => {
  const review = source("../src/render/review.ts");
  assert.match(review, /proposal\.dataset\.shortcut = "1"/);
  assert.match(review, /retain\.dataset\.shortcut = "2"/);
  assert.match(review, /discard\.dataset\.shortcut = "3"/);
  assert.match(review, /is-triage-current/);
  assert.match(review, /留存素材/);
  assert.match(review, /sws-review-material-board/);
  assert.match(review, /renderDueSection\(pendingColumn, "待甄别"/);
  assert.match(review, /renderDueSection\(retainedColumn, "留存素材"/);
  assert.match(review, /暂无留存素材；在“待审”中选择“留存”后会出现在这里/);
  assert.match(review, /placeholder = "搜索留存素材…"/);
  assert.match(review, /THOUGHT_MATERIAL_CATEGORIES\.map/);
  assert.match(review, /label: "未分类"/);
  assert.match(review, /plugin\.reviewMaterialSearch/);
  assert.match(review, /plugin\.reviewMaterialCategoryFilter/);
  assert.match(review, /显示 \${visible} \/ \${retained\.length}/);
  assert.match(review, /THOUGHT_MATERIAL_CATEGORIES/);
  assert.match(review, /\$\{material\.date\} · 思论/);
  assert.doesNotMatch(review, /\$\{material\.date\} · \$\{material\.sourceHeading\}/);
});

test("Today project dispatch uses one quiet square cue and only animates while projects remain unhandled", () => {
  const todos = source("../src/render/modules/todos.ts");
  const styles = source("../styles.css");
  assert.match(todos, /今天还没有从项目中安排推进/);
  assert.match(todos, /calendar-plus/);
  assert.match(todos, /is-pending/);
  assert.match(todos, /个项目待调度/);
  assert.match(todos, /project\.lifecycleState === "running" && pending\.has\(project\.stableId\)/);
  assert.doesNotMatch(todos, /pending\.size > 0[\s\S]*?: running/);
  assert.match(todos, /openTodayProjectDispatchMenu\(plugin, event, pendingDispatchIds\)/);
  assert.match(todos, /sws-project-dispatch-picker-search/);
  assert.match(todos, /project\.remainingDays/);
  assert.match(styles, /\.sws-project-dispatch-picker-list \{[^}]*overflow-y: auto/);
  assert.match(styles, /\.sws-project-dispatch-picker-list \{[^}]*flex-direction: column; gap: 7px;/);
  assert.match(styles, /\.sws-project-dispatch-picker-item \{[^}]*border-radius: 10px;/);
  assert.match(styles, /\.sws-project-dispatch-picker-item \{[^}]*background: #f6f5f7/);
  assert.match(styles, /\.theme-dark \.sws-project-dispatch-picker-item \{ background: #302f36; \}/);
  // The picker is attached to body, outside the normal Smart WorkSpace surface scope.
  // Its background must remain fully opaque even with transparent InkLight theme tokens.
  const dispatchSurface = styles.match(/\.sws-project-dispatch-picker \{[^}]*\}/)?.[0] ?? "";
  assert.match(dispatchSurface, /background: #fff;/);
  assert.match(dispatchSurface, /opacity: 1;/);
  assert.match(dispatchSurface, /backdrop-filter: none;/);
  assert.match(styles, /\.theme-dark \.sws-project-dispatch-picker \{ background: #[0-9a-f]{6}; \}/);
  assert.doesNotMatch(dispatchSurface, /background: var\(--sws-surface-raised/);

  assert.doesNotMatch(todos, /text: "安排今日推进"/);
  assert.match(todos, /今日项目调度已经处理，可以保持留白/);
  assert.match(styles, /@keyframes sws-project-dispatch-float/);
  assert.match(styles, /@keyframes sws-project-dispatch-glyph/);
  assert.match(styles, /@keyframes sws-project-dispatch-ripple/);
  const homepage = source("../src/render/homepage.ts");
  assert.match(homepage, /previousDispatch\.pendingCount > 0 && dispatch\.projectDispatchPendingIds\.length === 0/);
  assert.match(homepage, /playTodayDispatchCompletion\(fresh, previousDispatch\.actionIds\)/);
  assert.match(homepage, /text: "今日已安排"/);
  assert.match(styles, /@keyframes sws-project-dispatch-converge/);
  assert.match(styles, /@keyframes sws-project-dispatch-check/);
  assert.match(styles, /@keyframes sws-project-dispatch-arrival/);
  assert.match(styles, /prefers-reduced-motion/);
  assert.match(styles, /\.sws-review-material-row\.is-triage-current/);
  assert.match(styles, /button\.sws-review-material-title[\s\S]*?background:\s*transparent/);
});
