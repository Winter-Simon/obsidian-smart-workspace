import test from "node:test";
import assert from "node:assert/strict";
import { hasKeyEventsFrontmatter, parseKeyEvents, parseLegacyKeyEvents, serializeKeyEvents, writeKeyEvents, type KeyEvent } from "../src/data/key-events.ts";

const sample = [
  "# 1 实录", "一段实录", "", "# 关键事件", "", "- 黑体辐射 → 普朗克量子化", "  - 来源：[[2026-09-21#浮记]] · [[量子概念#理论]]", "- 下午恢复学习", "", "# 4 思论", "不应被写入关键事件"
].join("\n");

test("legacy 关键事件 parser 保留顺序和来源 wikilink，不限制条数", () => {
  const parsed = parseLegacyKeyEvents(`${sample.replace("- 下午恢复学习", "- 下午恢复学习\n- 第三项\n- 第四项")}`);
  assert.equal(parsed.length, 4);
  assert.deepEqual(parsed[0], { title: "黑体辐射 → 普朗克量子化", sources: ["[[2026-09-21#浮记]]", "[[量子概念#理论]]"] });
  assert.equal(parsed[3]?.title, "第四项");
});

test("Diary V2 writer 把关键事件写入 frontmatter，并让 frontmatter 成为 canonical", () => {
  const events: KeyEvent[] = [{ title: "由用户改写的标题", sources: ["[[2026-09-21#浮记]]"] }, { title: "晚间恢复", sources: [] }];
  const written = writeKeyEvents(sample, events);
  assert.equal(hasKeyEventsFrontmatter(written), true);
  assert.match(written, /关键事件:\n  - "由用户改写的标题"\n  - "晚间恢复"/);
  assert.match(written, /# 1 实录\n一段实录/);
  assert.match(written, /# 4 思论\n不应被写入关键事件/);
  assert.deepEqual(parseKeyEvents(written), [
    { title: "由用户改写的标题", sources: [] },
    { title: "晚间恢复", sources: [] }
  ]);
  assert.equal(parseKeyEvents(writeKeyEvents(written, [])).length, 0);
});

test("frontmatter 优先于 legacy section，旧 section 只作为 fallback", () => {
  const content = `---\n关键事件:\n  - "新事实"\n---\n\n${sample}`;
  assert.deepEqual(parseKeyEvents(content), [{ title: "新事实", sources: [] }]);
  assert.equal(parseLegacyKeyEvents(content)[0]?.title, "黑体辐射 → 普朗克量子化");
});

test("serializer 忽略空标题和非 wikilink 来源，但保留所有有效事件", () => {
  const written = serializeKeyEvents([
    { title: "  A   标题 ", sources: ["伪来源", "[[来源]]"] },
    { title: "", sources: [] },
    { title: "B", sources: [] }, { title: "C", sources: [] }, { title: "D", sources: [] }
  ]);
  assert.match(written, /- A 标题\n  - 来源：\[\[来源\]\]/);
  assert.match(written, /- D/);
});

test("legacy 缩进列表不误读，writer 可写入超过三条", () => {
  const source = "# 关键事件\n\n- 第一件\n  - 补充说明\n  - 来源：[[2026-09-27#3 浮记]]\n- 第二件\n";
  assert.deepEqual(parseLegacyKeyEvents(source), [
    { title: "第一件", sources: ["[[2026-09-27#3 浮记]]"] },
    { title: "第二件", sources: [] }
  ]);
  const written = writeKeyEvents(source, ["一", "二", "三", "四"].map((title) => ({ title, sources: [] })));
  assert.equal(parseKeyEvents(written).length, 4);
});

test("writer 保留 CRLF 日记换行", () => {
  const source = "---\r\n关键词: 量子\r\n---\r\n# 1 实录\r\n旧文\r\n# 关键事件\r\n\r\n- 旧事件\r\n# 4 思论\r\n正文";
  const written = writeKeyEvents(source, [{ title: "新事件", sources: [] }]);
  assert.equal(written.includes("\n") && !written.includes("\r\n"), false);
  assert.deepEqual(parseKeyEvents(written), [{ title: "新事件", sources: [] }]);
});
