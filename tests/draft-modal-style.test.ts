import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

test("决议草案 UI 已退场，仅保留旧数据兼容逻辑", () => {
  assert.equal(existsSync(new URL("../src/actions/draft-modals.ts", import.meta.url)), false);
  assert.doesNotMatch(main, /draft-modals|DecisionDraft(Create|Review|Prompt|Material|Measure|Investigation)Modal/);
  assert.doesNotMatch(styles, /smart-draft-create|smart-draft-review|smart-draft-modal-action|smart-draft-material|smart-draft-prompt/);
});
