import test from "node:test";
import assert from "node:assert/strict";
import { Script } from "node:vm";
import { readFileSync } from "node:fs";
import { FOCUS_FLOAT_HTML } from "../src/focus/desktop-view.ts";
import { focusMetricLiveText, focusMetricReceiptText, type FocusMetricSnapshot } from "../src/focus/metric-preview.ts";
const snapshot:FocusMetricSnapshot={projectId:"p",metricId:"m",name:"总学习时长",unit:"h",secondsPerUnit:3600,recordedValue:4.5,target:10};
test("live metric preview adds effective seconds without persisting or rounding internally",()=>{
  assert.equal(focusMetricLiveText(snapshot,1800),"总学习时长 · 预计 5 / 10 h · 本次 +0.5 h");
  assert.equal(focusMetricLiveText(snapshot,0),"总学习时长 · 预计 4.5 / 10 h · 满 1 分钟后计入");
  assert.equal(focusMetricLiveText(snapshot,59),"总学习时长 · 预计 4.5 / 10 h · 满 1 分钟后计入");
  assert.equal(focusMetricLiveText(snapshot,-60),"总学习时长 · 预计 4.5 / 10 h · 满 1 分钟后计入");
});
test("settlement states archived total, not estimated addition",()=>{
  assert.equal(focusMetricReceiptText({...snapshot,recordedValue:5},1800),"总学习时长 · 本次有效 0.5 h · 归档累计 5 / 10 h");
  assert.equal(focusMetricReceiptText(snapshot,59),"总学习时长 · 未满 1 分钟，本次不计入 · 归档累计 4.5 / 10 h");
});
test("native Focus runtime and final receipt contain safe projection anchors", () => {
  assert.match(FOCUS_FLOAT_HTML, /id="metric-live"/);
  assert.match(FOCUS_FLOAT_HTML, /metricLive\.textContent=p\.metric/);
  assert.doesNotThrow(() => new Script(FOCUS_FLOAT_HTML.split("<script>")[1]!.split("</script>")[0]!));
  const nativeSource = readFileSync(new URL("../src/focus/desktop-checkpoint.ts", import.meta.url), "utf8");
  assert.match(nativeSource, /id="metric-receipt"/);
  assert.match(nativeSource, /metricReceipt\.textContent=view\.kind/);
  assert.doesNotThrow(() => new Script(nativeSource.split("<script>")[1]!.split("</script>")[0]!));
});
