import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const text = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

test("0.20.4 release documentation remains archived", () => {
  assert.match(text("docs/releases/0.20.4.md"), /^# Smart WorkSpace 0\.20\.4\n/);
});

test("0.20.4 release notes preserve the user-owned real-machine acceptance boundary", () => {
  const notes = text("docs/releases/0.20.4.md");
  assert.match(notes, /Focus 显示字形/);
  assert.match(notes, /Today Todo/);
  assert.match(notes, /Day Inspector/);
  assert.match(notes, /真机视觉与 Windows\/Obsidian 跨应用行为由用户自行验收/);
});
