import test from "node:test";
import assert from "node:assert/strict";
import type { App } from "obsidian";
import { createDailySidecar } from "../src/data/daily-sidecar.ts";
import { buildDailyGapSnapshot, historicalRecordLabel, historicalRecordWritten, loadRecentDailyGapHistory } from "../src/data/daily-gap.ts";
import { historyAttention } from "../src/render/status-rail-state.ts";
import { recordCharacterCount } from "../src/data/record-supervision.ts";

const date = "2026-10-07", diaryPath = "知行纪实本末/2026-10-07.md", sidecarPath = ".smart-workspace/daily/2026-10-07.json";
const realDiarySample = "# 2026-10-07\n\n# 1 实录\n开始正式回归正常生活，大幅升级了现有系统。主要是修正了反馈系统。\n\n# 2 浮记\n\n# 3 思论\n";
function fixture(diaryText: string | null, oldRecordWritten = false) {
  const sidecar = createDailySidecar(date, diaryPath);
  sidecar.gapSnapshot = buildDailyGapSnapshot({ todos: [], projectActions: [], recordWritten: oldRecordWritten, finalized: true,
    updatedAt:"2026-10-07T16:26:14.886Z" });
  const source = JSON.stringify(sidecar);
  const reads: string[] = [], writes: string[] = [];
  const app = {vault:{adapter:{
    list:async(folder:string)=>{ assert.equal(folder,".smart-workspace/daily");return {files:[sidecarPath],folders:[]}; },
    exists:async(path:string)=>path===sidecarPath||path===diaryPath&&diaryText!==null,
    read:async(path:string)=>{reads.push(path);if(path===sidecarPath)return source;if(path===diaryPath&&diaryText!==null)return diaryText;throw Error("missing");},
    write:async(path:string)=>{writes.push(path);throw Error("read-only fixture");}
  }}} as unknown as App;
  return {app,reads,writes,sidecar};
}
test("2026-10-07 handwritten record counts despite a frozen zero-record snapshot",async()=>{
  assert.ok(recordCharacterCount(realDiarySample,["# 1 实录"])>20);
  const f=fixture(realDiarySample),entries=await loadRecentDailyGapHistory(f.app,"2026-10-08",14,["# 1 实录"]);
  assert.equal(entries.length,1);
  assert.equal(entries[0]!.date,date);
  assert.equal(entries[0]!.snapshot.records.count,0,"historical snapshot is immutable");
  assert.equal(entries[0]!.recordWrittenNow,true);
  assert.equal(historicalRecordWritten(entries[0]!),true);
  assert.equal(historicalRecordLabel(entries[0]!),"已补写");
  assert.equal(historyAttention(entries).missingRecords,0);
  assert.equal(historyAttention(entries).count,0);
  assert.deepEqual(f.writes,[],"neither user diary nor sidecar may be rewritten");
  assert.ok(f.reads.includes(diaryPath));
});
test("a section heading without record body remains a genuine missing record",async()=>{
  const f=fixture("# 2026-10-07\n# 1 实录\n\n# 2 浮记\n内容\n");
  const [entry]=await loadRecentDailyGapHistory(f.app,"2026-10-08");
  assert.equal(historicalRecordLabel(entry!),"未写");
  assert.equal(historyAttention([entry!]).missingRecords,1);
});
test("configured non-default record heading is used for live diary recognition",async()=>{
  const f=fixture("# 2026-10-07\n## 每日实事\n写了当天重要的经历\n");
  const [entry]=await loadRecentDailyGapHistory(f.app,"2026-10-08",14,["## 每日实事"]);
  assert.equal(historicalRecordLabel(entry!),"已补写");
  const [other]=await loadRecentDailyGapHistory(f.app,"2026-10-08",14,["# 1 实录"]);
  assert.equal(historicalRecordLabel(other!),"未写");
});
test("originally written record remains a historical fact if the later diary becomes unavailable",async()=>{
  const f=fixture(null,true);
  const [entry]=await loadRecentDailyGapHistory(f.app,"2026-10-08");
  assert.equal(entry!.snapshot.records.count,1);
  assert.equal(entry!.recordWrittenNow,undefined);
  assert.equal(historicalRecordLabel(entry!),"已写");
  assert.equal(historyAttention([entry!]).missingRecords,0);
});
test("a record-only delayed correction clears missing alert without hiding unresolved projects",async()=>{
  const f=fixture(realDiarySample);
  f.sidecar.gapSnapshot!.projects = {expected:1,advanced:0,unadvanced:1};
  f.sidecar.gapSnapshot!.projectItems = [{projectId:"p",projectName:"保留历史项目",state:"unadvanced",actions:["下一步"]}];
  // Build separately to preserve the fixed frozen state in the fake adapter.
  const raw=JSON.stringify(f.sidecar);
  const originalRead=f.app.vault.adapter.read.bind(f.app.vault.adapter);
  f.app.vault.adapter.read=async(path:string)=>path===sidecarPath?raw:originalRead(path);
  const [entry]=await loadRecentDailyGapHistory(f.app,"2026-10-08");
  const summary=historyAttention([entry!]);
  assert.equal(summary.missingRecords,0);
  assert.equal(summary.unadvancedProjects,1);
  assert.equal(summary.count,1);
  assert.equal(entry!.snapshot.projects.unadvanced,1);
});
