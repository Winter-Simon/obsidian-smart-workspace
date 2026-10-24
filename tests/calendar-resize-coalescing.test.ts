import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { calendarWeekGeometry, calendarWeekWindow, calendarWeekAt, calendarWeekIndex, calendarMajorWeek, calendarWeekMonth, calendarMonthNavigationWeek } from '../src/render/calendar-week-window.ts';

test('week viewport uses 3–5 rows from measured height, retaining at most ten DOM weeks',()=>{
 for(const height of [320,510,680,850,1000]) {
  const {rows,rowHeight}=calendarWeekGeometry(height);assert.ok(rows>=3&&rows<=5);
  for(const offset of [0,100.1,1040.8,2070]) {const range=calendarWeekWindow(offset*rowHeight,height,rowHeight);assert.ok(range.end-range.start<=10);}
 }
});
test('continuous weeks cross month/year/leap boundaries without month paging',()=>{
 assert.equal(calendarWeekAt('2026-09-28',1),'2026-10-05');
 assert.equal(calendarWeekAt('2026-12-28',1),'2027-01-04');
 assert.equal(calendarWeekAt('2024-02-26',1),'2024-03-04');
 assert.equal(calendarWeekIndex('2026-09-28','2026-10-04'),0);
 assert.equal(calendarWeekIndex('2026-09-28','2026-10-05'),1);
});
test('Header month follows Thursday of first mainly visible week with half-row threshold',()=>{
 assert.equal(calendarWeekMonth('2026-09-28'),'2026-10');
 assert.equal(calendarWeekMonth('2026-12-28'),'2026-12');
 assert.equal(calendarMajorWeek(1040.49*180,180),1040);
 assert.equal(calendarMajorWeek(1040.51*180,180),1041);
});
test('month picker keeps the requested Header month at both edges and across leap years',()=>{
 for(const year of [2021,2024,2026]) for(let month=1;month<=12;month++) {
  const prefix=`${year}-${String(month).padStart(2,'0')}`;
  const last=new Date(Date.UTC(year,month,0)).getUTCDate();
  for(const day of [1,last]) assert.equal(calendarWeekMonth(calendarMonthNavigationWeek(`${prefix}-${String(day).padStart(2,'0')}`)),prefix);
 }
 assert.equal(calendarMonthNavigationWeek('2021-08-31'),'2021-08-23');
 assert.equal(calendarMonthNavigationWeek('2021-05-01'),'2021-05-03');
});
test('native scroll batches work, ignores duplicate ResizeObserver heights and cleans up frames',()=>{
 const source=readFileSync(new URL('../src/render/calendar-week-scroll.ts',import.meta.url),'utf8');
 assert.match(source,/if \(frame \|\| disposed\) return/);
 assert.match(source,/Math.abs\(height - lastHeight\) < 0.5 && Math.abs\(rect.width - lastWidth\) < 0.5/);
 assert.match(source,/if \(resizeFrame\) return/);
 assert.match(source,/cancelAnimationFrame\(resizeFrame\)/);
 assert.match(source,/observer\?\.disconnect\(\)/);
 assert.match(source,/weeks.delete\(date\)/);
 assert.match(source,/origin = addDateOnlyDays\(origin, \(whole - WEEK_SCROLL_CENTER\) \* 7\)/);
 assert.doesNotMatch(source,/wheel|refreshCalendar|readBinary/);
});
test('resize instrumentation differentiates callback and reconcile',()=>{
 const source=readFileSync(new URL('../src/render/calendar-week-scroll.ts',import.meta.url),'utf8');
 assert.match(source,/instrument\("calendar-resize-observer-callback"\)/);
 assert.match(source,/instrument\("calendar-resize-reconcile"\)/);
});
