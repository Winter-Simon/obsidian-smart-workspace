import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { DailyGapHistoryEntry } from "../src/data/daily-gap.ts";
import { historicalGapDiaryIsLeave } from "../src/data/daily-gap.ts";
import { navigateFromDailyGap } from "../src/actions/daily-gap-navigation.ts";
import { acknowledgedHistoricalProjectEntries, historyAttention, pendingHistoricalGapEntries, pendingHistoricalGapCount } from "../src/render/status-rail-state.ts";

function history(date: string, written = false, completed = false): DailyGapHistoryEntry {
  return { date, recordWrittenNow: written, snapshot: {
    version:1,finalized:true,updatedAt:date,dayState:"no-progress",
    commitments:{total:0,completed:0,deferred:0,abandoned:0,unresolved:0},
    projects:{expected:0,advanced:0,unadvanced:0},
    commitmentItems:[],projectItems:[],
    records:{count:completed?1:0}
  } };
}

test("record-only Oct 7 gap disappears from actionable history after written later",()=>{
  const done=history("2026-10-07",true),stillMissing=history("2026-10-06");
  const visible=pendingHistoricalGapEntries([done,stillMissing]);
  assert.deepEqual(visible.map(e=>e.date),["2026-10-06"]);
  assert.equal(pendingHistoricalGapCount(done),0);
  assert.equal(historyAttention([done]).count,0);
  assert.equal(done.snapshot.records.count,0,"historical fact is frozen and unchanged");
});

test("real leave day suppresses historical reminders while preserving frozen gap evidence",()=>{
  const day=history("2026-10-14");
  day.snapshot.commitmentItems=[{id:"todo-1",title:"历史待办",state:"unresolved"}];
  day.snapshot.commitments.unresolved=1;
  day.snapshot.projects={expected:1,advanced:0,unadvanced:1};
  day.snapshot.projectItems=[{projectId:"p",projectName:"原计划",state:"unadvanced",actions:[]}];
  const before=JSON.stringify(day.snapshot);
  assert.equal(pendingHistoricalGapCount(day),3);
  day.excused=true;
  assert.equal(pendingHistoricalGapCount(day),0);
  assert.deepEqual(pendingHistoricalGapEntries([day]),[]);
  assert.deepEqual(historyAttention([day]),{count:0,affectedDays:0,signature:"",commitments:0,unadvancedProjects:0,missingRecords:0});
  assert.equal(JSON.stringify(day.snapshot),before,"leave must not rewrite historical facts");
  day.excused=false;
  assert.equal(pendingHistoricalGapCount(day),3,"resuming normal day must restore unresolved reminders");
});

test("leave applies only to actual YAML day-state and never diary prose",()=>{
  assert.equal(historicalGapDiaryIsLeave("---\n日状态: 请假\n请假说明:\n---\n# 1 实录\n"),true);
  assert.equal(historicalGapDiaryIsLeave("---\n日状态: \"请假\"\n---\n"),true);
  assert.equal(historicalGapDiaryIsLeave("---\n日状态: 正常\n---\n# 1 实录\n今天谈到了日状态: 请假"),false);
  assert.equal(historicalGapDiaryIsLeave("# 1 实录\n日状态: 请假"),false);
});

test("resolved commitments disappear from list; pending project remains visible",()=>{
  const done=history("2026-10-07",true);
  done.snapshot.commitmentItems=[{id:"todo",title:"过去待办",state:"unresolved",
    response:{kind:"completed-late",respondedAt:"2026-10-08"}}];
  done.snapshot.commitments.unresolved=1;
  assert.equal(pendingHistoricalGapEntries([done]).length,0);
  done.snapshot.projectItems=[{projectId:"p",projectName:"仍待处理",state:"unadvanced",actions:["去处理"]}];
  done.snapshot.projects={expected:1,advanced:0,unadvanced:1};
  assert.equal(pendingHistoricalGapEntries([done]).length,1);
  assert.equal(historyAttention([done]).count,1);
});

test("acknowledged project leaves pending history but remains in on-demand archive", () => {
  const done=history("2026-10-20",true);
  done.snapshot.projects={expected:1,advanced:0,unadvanced:1};
  done.snapshot.projectItems=[{
    projectId:"p",projectName:"示例项目Ⅱ",state:"unadvanced",actions:["完成今日指标配额"],
    response:{kind:"acknowledged",respondedAt:"2026-10-22T09:00:00.000Z"}
  }];
  assert.equal(pendingHistoricalGapCount(done),0);
  assert.deepEqual(pendingHistoricalGapEntries([done]),[]);
  assert.deepEqual(acknowledgedHistoricalProjectEntries([done]),[done]);
  assert.equal(historyAttention([done]).count,0);
  done.snapshot.commitmentItems=[{id:"t",title:"仍待回应",state:"unresolved"}];
  done.snapshot.commitments.unresolved=1;
  assert.deepEqual(pendingHistoricalGapEntries([done]),[done]);
  assert.deepEqual(done.snapshot.projectItems?.filter(item=>item.state==="unadvanced"&&!item.response),[]);
  assert.equal(historyAttention([done]).count,1);
  done.excused=true;
  assert.deepEqual(acknowledgedHistoricalProjectEntries([done]),[]);
});

test("modal defaults to actionable gaps and makes acknowledged history optional", () => {
  const source=readFileSync("src/actions/daily-gap-history-modal.ts","utf8");
  assert.match(source,/private showAcknowledged = false/);
  assert.match(source,/this\.showAcknowledged \? archived : pendingHistoricalGapEntries\(this\.entries\)/);
  assert.match(source,/查看已确认/);
  assert.match(source,/返回待处理/);
  assert.match(source,/Boolean\(item\.response\) === this\.showAcknowledged/);
  assert.match(source,/this\.entries = await this\.handlers\.respondProject/);
  assert.match(source,/this\.showAcknowledged && !acknowledgedHistoricalProjectEntries\(this\.entries\)\.length/);
  const styles=readFileSync("styles.css","utf8");
  assert.match(styles,/\.sws-gap-history-history-toggle/);
});

test("modal filters resolved days on open and after handling a response",()=>{
  const done=history("2026-10-07",true),open=history("2026-10-06",false);
  assert.deepEqual(pendingHistoricalGapEntries([done,open]).map(x=>x.date),["2026-10-06"]);
  const source=readFileSync("src/actions/daily-gap-history-modal.ts","utf8");
  assert.ok(source.includes("this.entries = entries"));
  assert.ok(source.includes("this.entries = await this.handlers.respond("));
  assert.ok(source.includes("this.showAcknowledged ? archived : pendingHistoricalGapEntries(this.entries)"));
});

test("project and diary navigation both close the modal BEFORE invoking navigation",()=>{
  const order:string[]=[];
  navigateFromDailyGap(()=>order.push("close"),()=>order.push("open"));
  assert.deepEqual(order,["close","open"]);
  const source=readFileSync("src/actions/daily-gap-history-modal.ts","utf8");
  assert.match(source,/diary\.addEventListener\("click", \(\) => this\.navigate\(\(\) => this\.handlers\.openDate/);
  assert.match(source,/button\("打开项目", "sws-gap-history-project-open", \(\) => this\.navigate\(\(\) => this\.handlers\.openProject/);
  assert.match(source,/navigateFromDailyGap\(\(\) => this\.close\(\), open\)/);
});

test("gap history modal uses an opaque light and dark surface, including its scrollable content",()=>{
  const styles=readFileSync("styles.css","utf8");
  assert.match(styles,/\.modal\.sws-gap-history-modal\s*\{[^}]*--sws-gap-history-surface:\s*#fcfbfd;/);
  assert.match(styles,/\.modal\.sws-gap-history-modal\s*\{[^}]*background:\s*var\(--sws-gap-history-surface\) !important;/);
  assert.match(styles,/\.theme-dark \.modal\.sws-gap-history-modal\s*\{\s*--sws-gap-history-surface:\s*#25242a;/);
  assert.match(styles,/\.modal\.sws-gap-history-modal \.modal-content\s*\{[^}]*background:\s*var\(--sws-gap-history-surface\) !important;/);
  assert.match(styles,/\.modal\.sws-gap-history-modal\s*\{[^}]*backdrop-filter:\s*none !important;/);
});

test("homepage keeps green all-clear icon but hides resolved gap summary",()=>{
  const source=readFileSync("src/render/workspace.ts","utf8");
  assert.match(source,/renderHistoricalGapSummary\(strip, pendingHistoricalGapEntries\(gapHistory\)\[0\]\)/);
  assert.match(source,/const latestGap = pendingHistoricalGapEntries\(gapHistory \?\? \[\]\)\[0\]/);
  assert.ok(source.includes('action.hidden = false'));
  assert.ok(source.includes('action.style.display = ""'));
  assert.ok(source.includes('action.toggleClass("has-pending", pending)'));
  assert.ok(source.includes('action.toggleClass("is-clear", !pending)'));
  assert.ok(source.includes('setIcon(icon, pending ? "clock-alert" : "circle-check")'));
  assert.ok(source.includes('state.count > 0 ? String(state.count) : ""'));
  const styles=readFileSync("styles.css","utf8");
  assert.match(styles,/button\.sws-history-attention\.is-clear\s*\{[^}]*color:\s*var\(--color-green/s);
  assert.match(styles,/button\.sws-history-attention\.has-pending\s*\{[^}]*animation:\s*sws-project-dispatch-float/s);
  assert.match(styles,/prefers-reduced-motion: reduce/);
  assert.match(source,/gapItem\.style\.display = latestGap \? "" : "none"/);
});
