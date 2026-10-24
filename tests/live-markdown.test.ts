import test from "node:test";
import assert from "node:assert/strict";
import { extractEditableProjectBody, replaceEditableProjectBody, splitProjectBodyBlocks } from "../src/data/project-body.ts";

test("extractEditableProjectBody 保留 frontmatter 并剔除项目日志区", () => {
  const source = `---
项目类型: 阅读
项目性质: 主项目
---

# 项目正文

此处是正卷正文。

# 3 项目日志

## 3.1 2026-08-20

- 启：
  - 决策：编入今日
`;
  const body = extractEditableProjectBody(source);
  assert.match(body, /# 项目正文/);
  assert.match(body, /此处是正卷正文/);
  assert.doesNotMatch(body, /项目日志/);
  assert.doesNotMatch(body, /2026-08-20/);
  assert.doesNotMatch(body, /项目类型:/);
});

test("replaceEditableProjectBody 只替换正文，保留 frontmatter 与项目日志", () => {
  const source = `---
项目类型: 阅读
状态: 进行中
---

# 项目正文

旧正文。

# 项目日志

## 2026-08-20

- 启：
  - 决策：编入今日
`;
  const next = replaceEditableProjectBody(source, "# 项目正文\n\n新正文。");
  assert.match(next, /项目类型: 阅读/);
  assert.match(next, /状态: 进行中/);
  assert.match(next, /新正文/);
  assert.doesNotMatch(next, /旧正文/);
  assert.match(next, /# 项目日志/);
  assert.match(next, /决策：编入今日/);
});

test("replaceEditableProjectBody 保留日志区内对 frontmatter 的更新", () => {
  const source = `---
项目类型: 阅读
当前输入: 0
---

# 项目正文

旧正文。

# 项目日志

## 2026-08-20

- 启：
  - 决策：编入今日
`;
  // 模拟案签改了 frontmatter、执行写了日志，随后正文编辑器保存
  const updatedFrontmatter = source.replace("当前输入: 0", "当前输入: 4.5");
  const next = replaceEditableProjectBody(updatedFrontmatter, "# 项目正文\n\n新正文。");
  assert.match(next, /当前输入: 4\.5/);
  assert.doesNotMatch(next, /当前输入: 0/);
  assert.match(next, /新正文/);
  assert.match(next, /决策：编入今日/);
});

test("replaceEditableProjectBody 不压缩项目日志区内空行", () => {
  const source = `---
项目类型: 阅读
---

# 项目正文

旧正文。

# 项目日志

## 2026-08-20

- 启：


  - 决策：编入今日
`;
  const next = replaceEditableProjectBody(source, "# 项目正文\n\n新正文。");
  assert.match(next, /# 项目日志\n\n## 2026-08-20\n\n- 启：\n\n\n  - 决策：编入今日/);
});

test("无项目日志时 replaceEditableProjectBody 仅替换正文", () => {
  const source = `---
项目类型: 阅读
---

# 项目正文

旧正文。
`;
  const next = replaceEditableProjectBody(source, "# 项目正文\n\n新正文。");
  assert.match(next, /项目类型: 阅读/);
  assert.match(next, /新正文/);
  assert.doesNotMatch(next, /旧正文/);
  assert.doesNotMatch(next, /项目日志/);
});

test("splitProjectBodyBlocks 按空行切分并合并连续列表", () => {
  const blocks = splitProjectBodyBlocks(`# 项目正文

第一段文字。

- 列表一
- 列表二

第二段。
`);
  assert.equal(blocks.length, 4);
  assert.equal(blocks[0], "# 项目正文");
  assert.equal(blocks[1], "第一段文字。");
  assert.equal(blocks[2], "- 列表一\n- 列表二");
  assert.equal(blocks[3], "第二段。");
});

test("splitProjectBodyBlocks 标题后列表不并入段落", () => {
  const blocks = splitProjectBodyBlocks(`# 项目正文

- 项一
- 项二
`);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0], "# 项目正文");
  assert.equal(blocks[1], "- 项一\n- 项二");
});

test("splitProjectBodyBlocks 空正文返回空数组", () => {
  assert.deepEqual(splitProjectBodyBlocks(""), []);
  assert.deepEqual(splitProjectBodyBlocks("  \n\n  "), []);
});
