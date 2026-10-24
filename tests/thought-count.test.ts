import test from "node:test";
import assert from "node:assert/strict";
import { countWrittenDiaryThoughts, countWrittenThoughts, hasWrittenThoughtBody } from "../src/data/thought-count.ts";

const headings = ["# 4 思论", "# 3 思论"];

test("正式思论只按实际正文计数，空 section 和只有标题不计数", () => {
  assert.equal(countWrittenDiaryThoughts("# 1 实录\n\n# 4 思论\n\n# 5 财政\n", headings), 0);
  assert.equal(countWrittenDiaryThoughts("# 4 思论\n\n## 4.1 只有标题\n\n## 4.2 仍然只有标题\n", headings), 0);
  assert.equal(countWrittenDiaryThoughts("# 4 思论\n\n## 4.1 空标题\n\n## 4.2 有正文\n\n真正写下的内容\n", headings), 1);
  assert.equal(countWrittenDiaryThoughts("# 4 思论\n\n没有子标题的正文\n", headings), 1);
});

test("临时思论忽略空白、注释和纯标题，正文非空才计数", () => {
  assert.equal(hasWrittenThoughtBody(""), false);
  assert.equal(hasWrittenThoughtBody("# 题目\n\n<!-- 占位 -->\n"), false);
  assert.equal(hasWrittenThoughtBody("# 题目\n\n正文"), true);
  assert.equal(countWrittenThoughts("# 4 思论\n", headings, [
    { kind: "thought", content: "" },
    { kind: "thought", content: "# 只有标题" },
    { kind: "record", content: "实录不属于思论" },
    { kind: "thought", content: "实际正文" }
  ]), 1);
});

test("正式日记与临时稿组合计数且空稿仍保留为独立稿件概念", () => {
  const diary = "# 4 思论\n\n## 4.1 已写\n\n正式正文\n\n## 4.2 空篇\n";
  const drafts = [
    { kind: "thought" as const, content: "" },
    { kind: "thought" as const, content: "临时正文" }
  ];
  assert.equal(drafts.length, 2);
  assert.equal(countWrittenThoughts(diary, headings, drafts), 2);
});
