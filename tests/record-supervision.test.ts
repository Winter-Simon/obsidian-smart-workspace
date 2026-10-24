import test from "node:test";
import assert from "node:assert/strict";
import { buildRecordSupervisionItems, recordCharacterCount, recordSupervisionDates } from "../src/data/record-supervision.ts";

test("实录督查只扫描昨日向前七个自然日", () => {
  assert.deepEqual(recordSupervisionDates(new Date("2026-08-21T12:00:00")), ["2026-08-20", "2026-08-19", "2026-08-18", "2026-08-17", "2026-08-16", "2026-08-15", "2026-08-14"]);
});

test("实录字数忽略标题、Markdown 标记、链接符号和空白", () => {
  const content = `# 1 实录\n\n**今日**完成了[[项目|主要项目]]，并记录后续安排。\n\n# 2 浮记\n\n不计入实录。`;
  assert.equal(recordCharacterCount(content, ["实录"]), Array.from("今日完成了主要项目，并记录后续安排。").length);
  assert.equal(recordCharacterCount("# 1 实录\n\n十个字左右\n", ["实录"]), 5);
  assert.equal(recordCharacterCount("# 2 浮记\n\n足够长但没有实录章节", ["实录"]), 0);
});

test("不足20字或缺少日记逐日生成督查，补足后自动消失", () => {
  const today = new Date("2026-08-21T12:00:00");
  const sources = [
    { date: "2026-08-20", content: null },
    { date: "2026-08-19", content: "# 1 实录\n\n只有十个字\n" },
    { date: "2026-08-18", content: "# 1 实录\n\n这里已经写满二十个以上的有效正文字符足以通过督查要求。\n" }
  ];
  const missing = buildRecordSupervisionItems(sources, ["# 1 实录"], today);
  assert.deepEqual(missing.map((item) => [item.diaryDate, item.missingDays]), [["2026-08-19", 2], ["2026-08-20", 1]]);
  const fixed = buildRecordSupervisionItems(sources.map((item) => item.date === "2026-08-20" ? { ...item, content: "# 实录\n\n昨日实录已经补写达到二十个以上有效正文字符，现已完成。" } : item), ["实录"], today);
  assert.deepEqual(fixed.map((item) => item.diaryDate), ["2026-08-19"]);
});
