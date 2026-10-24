import test from "node:test";
import assert from "node:assert/strict";
import { cleanThoughtDisplayTitle, hasMeaningfulText } from "../src/utils/display.ts";

test("空格、换行和空段落不构成有效日记正文", () => {
  assert.equal(hasMeaningfulText("  \n\n<p> </p>\n&nbsp;"), false);
  assert.equal(hasMeaningfulText("\n<!-- 占位 -->\n"), false);
  assert.equal(hasMeaningfulText("\n今日完成阅读。\n"), true);
});

test("思论标题只在显示层移除编号与模板前缀", () => {
  const source = "3.1 关于今日的运动报告";
  assert.equal(cleanThoughtDisplayTitle(source), "今日运动报告");
  assert.equal(source, "3.1 关于今日的运动报告");
});
