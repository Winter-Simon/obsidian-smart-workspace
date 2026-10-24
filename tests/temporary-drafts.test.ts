import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TFile } from "obsidian";
import { mergeTemporaryDraftsIntoDiary, recordDraftPath, safeDraftTitle, thoughtDraftPath, type TemporaryDraft } from "../src/data/temporary-drafts.ts";

class MockFile extends TFile {
  path: string;
  basename: string;
  stat: { ctime: number };
  constructor(path: string, basename: string, stat = { ctime: 0 }) {
    super();
    this.path = path;
    this.basename = basename;
    this.stat = stat;
  }
}

function draft(kind: TemporaryDraft["kind"], title: string, path: string, content: string, hash: string): TemporaryDraft {
  return { kind, title, file: new MockFile(path, path.split("/").pop()!.replace(/\.md$/, "")) as never, content, hash };
}

test("临时稿路径稳定且标题会安全化", () => {
  assert.equal(recordDraftPath("2026-09-01"), "知行纪实本末/临时稿/2026-09-01 实录.md");
  assert.equal(safeDraftTitle("  A/B: C?  "), "A B C");
  assert.equal(thoughtDraftPath("2026-09-01", " A/B "), "知行纪实本末/临时稿/2026-09-01 思论-A B.md");
});

test("空白实录临时稿可收卷且重复合并不重复插入", () => {
  const source = "# 1 实录\n\n# 4 思论\n\n# 5 财政\n- 08:00｜支出｜¥6.00｜餐饮｜微信｜早餐 <!-- sws-finance:FIN-1 -->\n";
  const record = draft("record", "实录", "知行纪实本末/临时稿/2026-09-01 实录.md", "", "REC");
  const first = mergeTemporaryDraftsIntoDiary(source, [record], ["# 1 实录"], ["# 4 思论"], "keep-official");
  assert.equal(first.conflict, null);
  assert.doesNotMatch(first.content, /sws-temp-merge/);
  const second = mergeTemporaryDraftsIntoDiary(first.content, [record], ["# 1 实录"], ["# 4 思论"], "keep-official", { recordHashes: ["REC"], thoughtHashes: [] });
  assert.equal(second.content, first.content);
  assert.equal((second.content.match(/sws-finance:FIN-1/g) ?? []).length, 1);
});

test("多篇思论临时稿按既有编号继续追加", () => {
  const source = "# 1 实录\n\n正文\n\n# 4 思论\n\n## 4.1 旧题\n\n旧文\n\n# 5 财政\n";
  const drafts = [
    draft("thought", "甲题", "知行纪实本末/临时稿/2026-09-01 思论-甲题.md", "甲文", "T1"),
    draft("thought", "乙题", "知行纪实本末/临时稿/2026-09-01 思论-乙题.md", "乙文", "T2")
  ];
  const result = mergeTemporaryDraftsIntoDiary(source, drafts, ["# 1 实录"], ["# 4 思论"], null);
  assert.match(result.content, /## 4\.2 甲题/);
  assert.match(result.content, /## 4\.3 乙题/);
  assert.ok(result.content.indexOf("## 4.3 乙题") < result.content.indexOf("# 5 财政"));
  assert.doesNotMatch(result.content, /sws-temp-merge/);
});

test("实录正式正文与临时稿冲突时返回选择项且不改正文", () => {
  const source = "# 1 实录\n\n正式正文\n\n# 4 思论\n";
  const record = draft("record", "实录", "知行纪实本末/临时稿/2026-09-01 实录.md", "临时正文", "REC2");
  const result = mergeTemporaryDraftsIntoDiary(source, [record], ["# 1 实录"], ["# 4 思论"], null);
  assert.ok(result.conflict);
  assert.equal(result.content, source);
});

test("思论入口按 0 篇新建、至少 1 篇进入今日思论选择器", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const modal = readFileSync(new URL("../src/actions/thought-title-modal.ts", import.meta.url), "utf8");
  const start = main.indexOf("async openThoughtTitleModal");
  const end = main.indexOf("async openFinanceQuickEntryModal", start);
  const source = main.slice(start, end);
  assert.match(source, /isThoughtLibraryPath\(file\.path\)/);
  assert.match(source, /createThoughtLibraryFile\(this\.app, today, safeDraftTitle\(title\)\)/);
  assert.doesNotMatch(source, /ensureThoughtTempDraft\(this\.app, today/);
  assert.doesNotMatch(source, /thoughtDrafts\.length === 1[\s\S]*?openFile\(thoughtDrafts\[0\]\.file\)/);
  assert.match(source, /thoughtDrafts\.length === 0[\s\S]*?createDraft\(\)/);
  assert.match(source, /new ThoughtDraftPickerModal/);
  assert.match(modal, /class ThoughtDraftPickerModal/);
  assert.match(modal, /今日思论/);
  assert.match(modal, /ArrowDown/);
  assert.match(modal, /ArrowUp/);
  assert.match(modal, /event\.key === "Enter"/);
  assert.match(modal, /event\.key\.toLowerCase\(\) === "n"/);
  assert.match(modal, /\+ 新建思论/);
  assert.doesNotMatch(modal, /打开选中稿/);
});
