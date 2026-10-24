import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isValidHistoricalCloseoutDate } from "../src/data/close-day.ts";
import { calculateStreakStatus, isStreakQualified } from "../src/feedback/streak.ts";
import { createDailySidecar, setDailyStreakCredit } from "../src/data/daily-sidecar.ts";
const main=readFileSync(new URL("../src/main.ts",import.meta.url),"utf8");
const gaps=readFileSync(new URL("../src/actions/daily-gap-history-modal.ts",import.meta.url),"utf8");
const editor=readFileSync(new URL("../src/actions/daily-close-modal.ts",import.meta.url),"utf8");
const homepage=readFileSync(new URL("../src/render/homepage.ts",import.meta.url),"utf8");
const todos=readFileSync(new URL("../src/render/modules/todos.ts",import.meta.url),"utf8");
const workspace=readFileSync(new URL("../src/data/workspace.ts",import.meta.url),"utf8");

test("only strictly past real calendar dates are eligible, including leap day",()=>{
  for(const date of ["2026-10-23","2024-02-29","2021-05-07"])assert.equal(isValidHistoricalCloseoutDate(date,"2026-10-24"),true);
  for(const date of ["2026-10-24","2026-10-25","2025-02-29","2026-02-30","blah",""])assert.equal(isValidHistoricalCloseoutDate(date,"2026-10-24"),false);
});
test("three independent entry routes share a date-validated historical editor",()=>{
  assert.match(main,/openHistoricalCloseout\(date: string\)/);
  assert.match(main,/if \(!isValidHistoricalCloseoutDate\(date, todayDateOnly\(\)\)\)/);
  assert.match(main,/openHistoricalCloseoutPicker\(\)/);
  assert.match(main,/new DateInputModal\(this\.app, "补录过去日期的实录", yesterday/);
  assert.match(main,/id: "backfill-historical-closeout"/);
  assert.match(gaps,/class DailyGapHistoryModal/);
  assert.match(gaps,/this\.handlers\.backfillDate\(entry\.date\)/);
  assert.match(gaps,/this\.handlers\.pickBackfillDate\(\)/);
  assert.match(todos,/plugin\.openHistoricalCloseoutPicker\(\)/);
  assert.match(main,/this\.openHistoricalCloseout\(yesterday\)/);
  assert.match(homepage,/pageContextText = plugin\.getCloseoutDate\(\)/);
  assert.match(editor,/private targetDate: string = todayDateOnly\(\)/);
});
test("opening the editor is read only until confirmation, and saved content targets selected date",()=>{
  const open=main.slice(main.indexOf("private async openCloseoutForDate("),main.indexOf("/** An embedded closeout editor"));
  assert.ok(open.includes('existingDiary instanceof TFile ? this.app.vault.cachedRead(existingDiary) : Promise.resolve("")'));
  assert.doesNotMatch(open,/await ensureDiaryForDate\(this\.app, this\.settings, date\)/);
  assert.match(open,/loadTemporaryDrafts\(this\.app, date\)/);
  assert.match(open,/loadThoughtLibrarySnapshots\(this\.app, date\)/);
  assert.match(open,/loadProjectDispatchData\(this\.app, this\.settings, new Date\(/);
  assert.match(open,/buildCloseoutMaterials\(date, content, day, data/);
  assert.match(open,/this\.closeDay\(date, null, input, correctionMode/);
});
test("closed days must confirm correction and keep prior snapshot; normal closes stay unique",()=>{
  assert.match(main,/if \(!sidecar\?\.closeSnapshot\) \{/);
  assert.match(main,/new ConfirmActionModal\([\s\S]*?"修订历史实录？"/);
  assert.match(main,/this\.openCloseoutForDate\(date, "grace"\)/);
  const pipeline=main.slice(main.indexOf("private async closeDay("),main.indexOf("private async mergeTemporaryDraftsForDate("));
  assert.match(pipeline,/appendDailyCloseCorrection\(sidecar, "grace", sidecar\.closeSnapshot, closedAt\)/);
  assert.match(pipeline,/setDailyStreakCredit\(/);
  assert.match(pipeline,/await saveCloseoutDiary\(/);
  assert.match(pipeline,/if \(!isGraceCorrection && \(existingSidecar\?\.closeSnapshot/);
});
test("historical backfill Streak credit persists by original day, even beyond 90-day overview",()=>{
  const day=createDailySidecar("2026-01-09","journal/2026-01-09.md");
  setDailyStreakCredit(day,75,true,"2026-10-24T01:00:00.000Z","close");
  assert.equal(day.date,"2026-01-09");
  assert.equal(day.streakCredit?.journalComplete,true);
  assert.equal(isStreakQualified(day.streakCredit?.progress,day.streakCredit?.journalComplete),true);
  const status=calculateStreakStatus([
    {date:"2026-01-08",progress:80,journalComplete:true,finalized:true},
    {date:"2026-01-09",progress:75,journalComplete:true,finalized:true}
  ],"2026-01-10");
  assert.equal(status.best,2);
  assert.match(main,/frontmatter\["历史实录Streak进度"\] = refreshed\.report\.todayProgress\.value/);
  assert.match(main,/frontmatter\["历史实录Streak合格"\] = lockedDay\?\.journalComplete === true/);
  assert.match(workspace,/frontmatter\["历史实录Streak进度"\]/);
  assert.match(workspace,/progressSource: file\.basename === date \? "live-today-progress" : credited \? "historical-close-credit"/);
});
