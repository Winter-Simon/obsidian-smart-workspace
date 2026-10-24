import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyDiaryPropertyPatch, DIARY_HANDLED_PROPERTY_KEY, diaryPropertyCommitPatch, diaryRelayCommitPatch, diaryRelayStatus, ensureExistingOrCreate, extractDiaryRecord, extractFrontmatterFields, extractFrontmatterValues, inferDiaryPropertyType, isDiaryRetiredProperty, missingRequiredDiaryProperties, normalizeDiaryDate, normalizeDiaryTime, orderDiaryPropertyKeys, replaceDiaryRecord, shiftDiaryTimeByMinutes, tokenizeDiaryListInput } from "../src/data/diary-editor.ts";

test("今日日记不存在时创建，重复调用复用同一文件", async () => {
  let createCount = 0;
  const create = async () => {
    createCount++;
    return { path: "日记/2026-08-21.md" };
  };
  const first = await ensureExistingOrCreate(null, create);
  const second = await ensureExistingOrCreate(first, create);
  assert.equal(first.path, "日记/2026-08-21.md");
  assert.equal(second, first);
  assert.equal(createCount, 1);
});

test("日记编辑器识别并规范时间，空时间保持为空", () => {
  assert.equal(normalizeDiaryTime(""), "");
  assert.equal(normalizeDiaryTime("830"), "08:30");
  assert.equal(normalizeDiaryTime("8:30"), "08:30");
  assert.equal(normalizeDiaryTime("7：05"), "07:05");
  assert.equal(normalizeDiaryTime("25:00"), "");
});

test("日记编辑器可从 frontmatter 读取属性", () => {
  const fields = extractFrontmatterFields("---\n睡觉时间: 23:10\n起床时间:\n---\n# 1 实录\n");
  assert.equal(fields["睡觉时间"], "23:10");
  assert.equal(fields["起床时间"], "");
});

test("实录章节兼容自动编号并重复保存不产生重复章节", () => {
  const source = "---\n关键词: 原有\n---\n# 1 实录\n\n旧实录\n\n## 1.1 细节\n\n细节正文\n\n# 2 浮记\n\n浮记正文\n";
  assert.equal(extractDiaryRecord(source, ["# 实录"]), "旧实录\n\n## 1.1 细节\n\n细节正文");
  const first = replaceDiaryRecord(source, ["# 实录"], "# 1 实录", "新实录");
  const second = replaceDiaryRecord(first, ["# 实录"], "# 1 实录", "再次修改");
  assert.equal((second.match(/实录/g) ?? []).length, 1);
  assert.match(second, /关键词: 原有/);
  assert.match(second, /再次修改/);
  assert.match(second, /浮记正文/);
});

test("实录识别兼容无编号和多级编号标题", () => {
  assert.equal(extractDiaryRecord("# 实录\n\n无编号正文\n\n# 浮记\n", ["# 1 实录"]), "无编号正文");
  assert.equal(extractDiaryRecord("## 1.1 实录\n\n多级编号正文\n\n## 1.2 浮记\n", ["# 1 实录"]), "多级编号正文");
});

test("缺少实录章节时安全补建且不覆盖原有正文", () => {
  const source = "---\n关键词: 原有\n---\n# 2 浮记\n\n浮记正文\n";
  const next = replaceDiaryRecord(source, ["# 实录"], "# 1 实录", "今日实录");
  assert.match(next, /# 1 实录/);
  assert.match(next, /今日实录/);
  assert.match(next, /浮记正文/);
});

test("日记属性按 YAML 类型识别并保留数组、布尔、数字和日期", () => {
  const values = extractFrontmatterValues(`---
关键词:
  - 公考
  - 阅读
开销:
  - 午饭15
复盘: true
某统计值: 12
计划日期: 2026-08-21
2026计划: 2026计划
---
`);
  assert.deepEqual(values["关键词"], ["公考", "阅读"]);
  assert.deepEqual(values["开销"], ["午饭15"]);
  assert.equal(isDiaryRetiredProperty("开销"), true);
  assert.ok(!orderDiaryPropertyKeys(values).includes("开销"));
  assert.equal(inferDiaryPropertyType("关键词", values["关键词"]), "list");
  assert.equal(inferDiaryPropertyType("人物", ["Marcus", "孔子"]), "list");
  assert.equal(inferDiaryPropertyType("复盘", values["复盘"]), "boolean");
  assert.equal(inferDiaryPropertyType("某统计值", values["某统计值"]), "number");
  assert.equal(inferDiaryPropertyType("计划日期", values["计划日期"]), "date");
  assert.equal(inferDiaryPropertyType("2026计划", values["2026计划"]), "text");
});

test("日记属性 patch 只更新已编辑字段，不删除未知 frontmatter", () => {
  const frontmatter: Record<string, unknown> = {
    关键词: ["公考", "阅读"],
    复盘: true,
    未知属性: "保留"
  };
  applyDiaryPropertyPatch(frontmatter, { 关键词: ["阅读", "写作"], 复盘: false }, { 关键词: "list", 复盘: "boolean" }, ["关键词", "复盘"]);
  assert.deepEqual(frontmatter["关键词"], ["阅读", "写作"]);
  assert.equal(frontmatter["复盘"], false);
  assert.equal(frontmatter["未知属性"], "保留");
});

test("日记时间和日期允许为空并保存稳定格式", () => {
  assert.equal(normalizeDiaryTime(""), "");
  assert.equal(normalizeDiaryTime("7：20"), "07:20");
  assert.equal(normalizeDiaryDate("2026/8/21"), "2026-08-21");
  assert.equal(normalizeDiaryDate(""), "");
});

test("起床与睡觉时间保留为可选属性，不再作为日记或收卷必填", () => {
  assert.deepEqual(tokenizeDiaryListInput(" 阅读  公考 实事求是 阅读 "), ["阅读", "公考", "实事求是"]);
  const frontmatter: Record<string, unknown> = { [DIARY_HANDLED_PROPERTY_KEY]: ["关键词", "人物"] };
  assert.deepEqual(missingRequiredDiaryProperties(frontmatter), []);
  assert.equal(diaryPropertyCommitPatch(frontmatter, {
    sleepTime: "230",
    wakeTime: "08:00",
    keywords: "阅读 公考 实事求是 阅读",
    people: ""
  }), null);
  assert.equal(frontmatter["睡觉时间"], "02:30");
  assert.equal(frontmatter["起床时间"], "08:00");
  assert.deepEqual(frontmatter["关键词"], ["阅读", "公考", "实事求是"]);
  assert.deepEqual(frontmatter["人物"], []);
  assert.deepEqual(missingRequiredDiaryProperties(frontmatter), []);
  assert.deepEqual(frontmatter[DIARY_HANDLED_PROPERTY_KEY], ["关键词", "人物"]);
});

test("日记属性允许不填写起床与睡觉时间，只有非空非法时间才报错", () => {
  const frontmatter: Record<string, unknown> = {};
  assert.equal(diaryPropertyCommitPatch(frontmatter, { sleepTime: "", wakeTime: "", keywords: "学习", people: "" }), null);
  assert.equal(frontmatter["睡觉时间"], "");
  assert.equal(frontmatter["起床时间"], "");
  assert.deepEqual(frontmatter["关键词"], ["学习"]);
  assert.equal(diaryPropertyCommitPatch({}, { sleepTime: "25:99", wakeTime: "", keywords: "", people: "" }), "请输入合法睡觉时间，例如 02:30。");
  assert.equal(diaryPropertyCommitPatch({}, { sleepTime: "", wakeTime: "99:00", keywords: "", people: "" }), "请输入合法起床时间，例如 08:30。");
});

test("旧日记接力 handled 仅保留兼容读取", () => {
  const frontmatter: Record<string, unknown> = { 睡觉时间: "23:30", 起床时间: "08:00", [DIARY_HANDLED_PROPERTY_KEY]: ["人物"] };
  const status = diaryRelayStatus(frontmatter);
  assert.equal(status.completed, 3);
  assert.equal(status.nextKey, "关键词");
  assert.equal(diaryRelayCommitPatch(frontmatter, "人物", "", []), null);
  assert.deepEqual(frontmatter["人物"], []);
});

test("日记接力时间快捷步进按日内循环", () => {
  assert.equal(shiftDiaryTimeByMinutes("23:50", 20), "00:10");
  assert.equal(shiftDiaryTimeByMinutes("00:10", -20), "23:50");
});

test("日记属性弹窗显式保护中文输入法 composition", () => {
  const source = readFileSync(new URL("../src/actions/diary-capture-modal.ts", import.meta.url), "utf8");
  assert.match(source, /event\.isComposing/);
  assert.match(source, /compositionstart/);
  assert.match(source, /compositionend/);
  assert.match(source, /event\.keyCode === 229/);
});
