import test from "node:test";
import assert from "node:assert/strict";
import {
  findHeadingSection,
  headingSubjectEquals,
  normalizeHeadingSubject,
  parseSemanticHeading
} from "../src/utils/markdown.ts";
import { parseProjectLogs } from "../src/data/dossier-logic.ts";
import { upsertProjectLogBlock } from "../src/data/workspace-logic.ts";

test("parseSemanticHeading 识别标题层级与主体", () => {
  assert.deepEqual(parseSemanticHeading("# 项目日志"), { level: 1, subject: "项目日志" });
  assert.deepEqual(parseSemanticHeading("# 3 项目日志"), { level: 1, subject: "项目日志" });
  assert.deepEqual(parseSemanticHeading("# 2项目日志"), { level: 1, subject: "项目日志" });
  assert.deepEqual(parseSemanticHeading("## 2026-08-20"), { level: 2, subject: "2026-08-20" });
  assert.deepEqual(parseSemanticHeading("## 3.1 2026-08-20"), { level: 2, subject: "2026-08-20" });
  assert.equal(parseSemanticHeading("普通文本"), null);
  assert.deepEqual(parseSemanticHeading("### 3.2 附注"), { level: 3, subject: "附注" });
});

test("normalizeHeadingSubject 去除自动编号前缀", () => {
  assert.equal(normalizeHeadingSubject("项目日志"), "项目日志");
  assert.equal(normalizeHeadingSubject("3 项目日志"), "项目日志");
  assert.equal(normalizeHeadingSubject("2项目日志"), "项目日志");
  assert.equal(normalizeHeadingSubject("3.1 2026-08-20"), "2026-08-20");
  assert.equal(normalizeHeadingSubject("1.2.3 章节标题"), "章节标题");
  assert.equal(normalizeHeadingSubject("12 列表项"), "列表项");
  assert.equal(normalizeHeadingSubject("3. 项目日志"), "项目日志");
  // 纯数字正文不应误伤
  assert.equal(normalizeHeadingSubject("2026-08-20"), "2026-08-20");
  assert.equal(normalizeHeadingSubject("42"), "42");
  assert.equal(normalizeHeadingSubject("1、项目任务"), "项目任务");
  assert.equal(normalizeHeadingSubject("1.1. 项目任务"), "项目任务");
  assert.equal(normalizeHeadingSubject("一、项目任务"), "项目任务");
  assert.equal(normalizeHeadingSubject("（一）项目任务"), "项目任务");
  assert.equal(normalizeHeadingSubject("(一) 项目任务"), "项目任务");
  assert.equal(normalizeHeadingSubject("① 项目任务"), "项目任务");
  assert.equal(normalizeHeadingSubject("2026 项目总结"), "2026 项目总结");
  assert.equal(normalizeHeadingSubject("3D打印"), "3D打印");
  assert.equal(normalizeHeadingSubject("70kg目标"), "70kg目标");
});

test("semantic heading 编号族按统一 helper 归一，正文型数字保持原样", () => {
  const cases: Array<[string, string]> = [
    ["项目任务", "项目任务"],
    ["1 项目任务", "项目任务"],
    ["1. 项目任务", "项目任务"],
    ["1、项目任务", "项目任务"],
    ["1.1 项目任务", "项目任务"],
    ["1.1. 项目任务", "项目任务"],
    ["一、项目任务", "项目任务"],
    ["（一）项目任务", "项目任务"],
    ["(一) 项目任务", "项目任务"],
    ["① 项目任务", "项目任务"],
    ["2026 项目总结", "2026 项目总结"],
    ["2026-09-06", "2026-09-06"],
    ["3D打印", "3D打印"],
    ["70kg目标", "70kg目标"]
  ];
  for (const [source, expected] of cases) assert.equal(parseSemanticHeading(`## ${source}`)?.subject, expected, source);
});

test("headingSubjectEquals 比较主体且可限定层级", () => {
  assert.equal(headingSubjectEquals("# 项目日志", "项目日志"), true);
  assert.equal(headingSubjectEquals("# 3 项目日志", "项目日志"), true);
  assert.equal(headingSubjectEquals("# 2项目日志", "项目日志"), true);
  assert.equal(headingSubjectEquals("## 2026-08-20", "2026-08-20"), true);
  assert.equal(headingSubjectEquals("## 3.1 2026-08-20", "2026-08-20"), true);
  assert.equal(headingSubjectEquals("# 项目日志", "项目日志", 2), false);
  assert.equal(headingSubjectEquals("## 2026-08-20", "2026-08-20", 1), false);
  assert.equal(headingSubjectEquals("普通文本", "项目日志"), false);
});

test("findHeadingSection 对自动编号标题定位一致", () => {
  const sample = `# 1 序

开头文字。

# 3 项目日志

## 3.1 2026-08-20

- 启：
  - 决策：编入今日

# 4 结语
`;
  const section = findHeadingSection(sample, "项目日志");
  assert.ok(section, "应找到项目日志 section");
  assert.equal(section.startLine, 4);
  assert.equal(section.endLine, 11);
  const lines = sample.split(/\r?\n/);
  assert.equal(lines[section.startLine], "# 3 项目日志");
  assert.equal(lines[section.endLine], "# 4 结语");
});

test("parseProjectLogs 识别各类编号标题", () => {
  const variants = [
    "# 项目日志\n\n## 2026-08-20\n\n- 启：\n  - 决策：编入今日\n",
    "# 3 项目日志\n\n## 3.1 2026-08-20\n\n- 启：\n  - 决策：编入今日\n",
    "# 2项目日志\n\n## 5 2026-08-20\n\n- 启：\n  - 决策：编入今日\n"
  ];
  for (const source of variants) {
    const logs = parseProjectLogs(source);
    assert.equal(logs.length, 1, `应解析出 1 条日志：${JSON.stringify(source)}`);
    assert.equal(logs[0].date, "2026-08-20");
    assert.equal(logs[0].decision, "编入今日");
  }
});

test("upsertProjectLogBlock 不因编号新建重复 section 或日期", () => {
  const first = upsertProjectLogBlock(
    "# 3 项目日志\n\n## 3.1 2026-08-20\n\n- 启：\n  - 决策：编入今日\n",
    "2026-08-20",
    "末",
    ["输入实际完成：2章", "状态：部分完成"]
  );
  const second = upsertProjectLogBlock(first, "2026-08-20", "末", ["输入实际完成：1章", "状态：部分完成"]);
  assert.equal((second.match(/# 3 项目日志/g) ?? []).length, 1, "不得新建第二个项目日志标题");
  assert.equal((second.match(/2026-08-20/g) ?? []).length, 1, "不得新建重复日期节点");
  assert.equal((second.match(/- 末：/g) ?? []).length, 1);
  assert.match(second, /输入实际完成：1章/);
  assert.doesNotMatch(second, /输入实际完成：2章/);
});

test("dossier 正文剔除项目日志区不因编号失效", () => {
  const source = `# 1 项目正文

此处是正卷正文。

# 3 项目日志

## 3.1 2026-08-20

- 启：
  - 决策：编入今日
`;
  const body = source.replace(/(?:^|\n)#[^\n]*项目日志[\s\S]*$/m, "").trim();
  assert.match(body, /# 1 项目正文/);
  assert.match(body, /此处是正卷正文/);
  assert.doesNotMatch(body, /项目日志/);
  assert.doesNotMatch(body, /2026-08-20/);
});

test("项目任务、结项清单和历史读取共享 semantic heading normalization", async () => {
  const { parseProjectTasks } = await import("../src/data/project-tasks.ts");
  const { parseProjectLogs } = await import("../src/data/dossier-logic.ts");
  const source = [
    "# 项目正文",
    "## 1、项目任务",
    "- [ ] 执行 <!-- sws:project-task:T1 -->",
    "## （二）结项清单",
    "- [x] 总结 <!-- sws:project-task:T2 -->",
    "# 3 项目日志",
    "## 3.1 2026-09-06",
    "- 启：\n  - 决策：编入今日"
  ].join("\n");
  const tasks = parseProjectTasks(source);
  assert.deepEqual(tasks.map((task) => [task.title, task.section]), [["执行", "task"], ["总结", "checklist"]]);
  assert.equal(parseProjectLogs(source).length, 1);
});
