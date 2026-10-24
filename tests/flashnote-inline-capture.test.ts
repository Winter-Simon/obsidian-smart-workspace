import assert from "node:assert/strict";
import test from "node:test";
import { commitInlineFlashnote } from "../src/data/flashnote-inline-capture.ts";

test("inline capture trims once and writes through the supplied canonical path exactly once", async () => {
  const writes: string[] = [];
  let fallbacks = 0;
  let restores = 0;
  const result = await commitInlineFlashnote("  中文 & <记录>  ", { wasMinimized: true, wasFocused: false }, {
    write: async (value) => { writes.push(value); },
    fallback: () => { fallbacks++; },
    restore: () => { restores++; }
  });
  assert.equal(result, "written");
  assert.deepEqual(writes, ["中文 & <记录>"]);
  assert.equal(fallbacks, 0);
  assert.equal(restores, 1);
});

test("blank inline capture never writes", async () => {
  let writes = 0;
  const result = await commitInlineFlashnote(" \n\t ", null, {
    write: async () => { writes++; }, fallback: () => {}, restore: () => {}
  });
  assert.equal(result, "blank");
  assert.equal(writes, 0);
});

test("inline write failure opens the existing modal fallback with the captured draft", async () => {
  let draft = "";
  const error = new Error("write failed");
  const result = await commitInlineFlashnote("保留我", null, {
    write: async () => { throw error; },
    fallback: (_context, value, cause) => { draft = value; assert.equal(cause, error); },
    restore: () => {}
  });
  assert.equal(result, "fallback");
  assert.equal(draft, "保留我");
});
