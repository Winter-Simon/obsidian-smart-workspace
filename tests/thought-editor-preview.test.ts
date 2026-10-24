import test from "node:test";
import assert from "node:assert/strict";
import { EditorState } from "@codemirror/state";
import { thoughtBlocks } from "../src/thoughts/blocks.ts";
import { mapUnchangedThoughtPreviews } from "../src/thoughts/preview-changes.ts";

function setup(source: string) {
  const state = EditorState.create({ doc: source });
  const blocks = thoughtBlocks(source).map((block) => ({ ...block, html: "<p>" + block.source + "</p>" }));
  return { state, blocks };
}

test("typing at a rendered paragraph end never strands new characters below a block widget", () => {
  const source = "显然不是可以的1111";
  const { state, blocks } = setup(source);
  const update = state.update({ changes: { from: source.length, insert: "1" }, selection: { anchor: source.length + 1 } });
  assert.equal(update.state.doc.toString(), source + "1");
  assert.deepEqual(mapUnchangedThoughtPreviews(blocks, update.changes, update.state.doc), []);
});

test("typing at start or inside a preview block invalidates it before async rendering", () => {
  const { state, blocks } = setup("一段原文");
  for (const position of [0, 2]) {
    const update = state.update({ changes: { from: position, insert: "甲" } });
    assert.deepEqual(mapUnchangedThoughtPreviews(blocks, update.changes, update.state.doc), []);
  }
});

test("an edit on another paragraph does not repaint unrelated Markdown previews", () => {
  const source = "第一段预览\n\n第二段预览";
  const { state, blocks } = setup(source);
  assert.equal(blocks.length, 2);
  const update = state.update({ changes: { from: source.length, insert: "字" } });
  const kept = mapUnchangedThoughtPreviews(blocks, update.changes, update.state.doc);
  assert.deepEqual(kept, [blocks[0]]);
});

test("inserting text in an empty line preserves the previous paragraph's preview", () => {
  const source = "第一段\n\n";
  const { state, blocks } = setup(source);
  const update = state.update({ changes: { from: source.length, insert: "第二段" } });
  assert.deepEqual(mapUnchangedThoughtPreviews(blocks, update.changes, update.state.doc), blocks);
});

test("edits before a separate rendered paragraph correctly map its offsets", () => {
  const source = "前文\n\n后文";
  const { state, blocks } = setup(source);
  const update = state.update({ changes: { from: 0, insert: "甲乙" } });
  const kept = mapUnchangedThoughtPreviews(blocks, update.changes, update.state.doc);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].source, "后文");
  assert.equal(kept[0].from, blocks[1].from + 2);
  assert.equal(kept[0].to, blocks[1].to + 2);
});
