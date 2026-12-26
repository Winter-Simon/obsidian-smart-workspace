import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runtime } from './support/runtime.mjs';
const view=await runtime(['render/schedule-summary','render/calendar-layout','settings/model','i18n/language']);
const six=Array.from({length:6},(_,i)=>({todoId:'id'+i,important:false,completed:false,reminderAt:null,estimatedMinutes:null}));
test('Calendar days have a stable priority order, separate deadline counts and disjoint hidden sets',()=>{
  for(const date of ['2026-12-26','2026-12-27']){
    const ordinary=six.map(t=>({...t,scheduledDate:date}));
    const all=view.monthSchedule(ordinary,[],false);
    assert.deepEqual(all.entries.map(e=>e.todo.todoId),six.map(x=>x.todoId));
    assert.equal(view.calendarMonthVisibleCount(all.entries.length,3),3);
    assert.deepEqual(view.monthRemainder(all.entries,3),{display:'+3',label:'另有 3 项'});
    assert.equal(all.filtered,0);
    ordinary[4].important=true;ordinary[2].reminderAt=12345;
    const mixed=view.monthSchedule(ordinary,[{id:'p'}],false);
    assert.deepEqual(mixed.entries.map(e=>e.kind==='todo'?e.todo.todoId:e.deadline.id),['p','id2','id4','id0','id1','id3','id5']);
    assert.deepEqual(view.monthRemainder(mixed.entries,3),{display:'+4',label:'另有 4 项'});
    const filtered=view.monthSchedule(ordinary,[],true);
    assert.deepEqual(filtered.entries.map(e=>e.todo.todoId),['id2','id4']);
    assert.equal(filtered.filtered,4);
    assert.deepEqual(view.monthRemainder(filtered.entries,3),{display:'',label:''});
    ordinary[2].important=true;ordinary[3].completed=true;
    assert.equal(view.monthSchedule(ordinary,[],true).filtered,3);
    assert.equal(view.monthSchedule(ordinary,[],true).entries.length,2);
    assert.equal(view.monthSchedule(ordinary,[],false).entries.length,5);
  }
});
test('Adjacent month navigation preserves the intended year and month across short months and boundary weeks',()=>{
  for(const [date,delta,month] of [['2026-12-26',1,'2027-01'],['2027-01-01',-1,'2026-12'],['2024-01-31',1,'2024-02'],['2026-03-31',-1,'2026-02']]){
    const next=view.adjacentCalendarMonth(date,delta);
    const offset=(Date.parse(month+'-01T00:00:00Z')-Date.parse(next+'T00:00:00Z'))/86400000;
    assert.ok(offset>=0 && offset<7, 'The first week must include day 1 of '+month);
    assert.equal(new Date(next+'T00:00:00Z').getUTCDay(),1);
  }
});
test('Planner reports counts first, then partial estimates and only explicit daily limits',()=>{
  assert.equal(view.plannerSummary([]).label,'0 项');
  assert.equal(view.plannerSummary(six).label,'6 项');
  const partial=[{estimatedMinutes:45},{estimatedMinutes:null}];
  assert.equal(view.plannerSummary(partial).label,'2 项 · 已排 45min · 1 项未估时');
  assert.equal(view.plannerSummary(partial,480).label,'2 项 · 已排 45min / 可用 8h · 1 项未估时');
  assert.equal(view.plannerSummary(six,480).label,'6 项 · 可用 8h');
  assert.equal(view.plannerSummary(partial,30).over,true);
  assert.equal(view.plannerSummary(partial,0).over,true);
  assert.equal(view.plannerSummary(six,0).over,false);
  view.setUiLanguage('en');
  assert.equal(view.plannerSummary([partial[0]]).label,'1 task · 45min scheduled');
  view.setUiLanguage('zh-CN');
});
test('Daily capacity provenance survives explicit 480, zero, partial overrides and legacy materialized defaults',()=>{
  const full={...view.DEFAULT_PLANNER_CAPACITY_BY_WEEKDAY};
  assert.deepEqual(view.plannerCapacityDays(undefined),[]);
  assert.deepEqual(view.plannerCapacityDays(full),[]);
  assert.deepEqual(view.plannerCapacityDays({sun:480}),['sun']);
  assert.deepEqual(view.plannerCapacityDays({...full,mon:0,wed:600}),['mon','wed']);
  assert.deepEqual(view.plannerCapacityDays(full,['sun','mon','bogus','mon']),['mon','sun']);
  assert.deepEqual(view.plannerCapacityDays({mon:'bogus',wed:undefined}),[]);
});

test('Narrow calendar reserves a footer only when needed and counts mixed deadlines independently',()=>{
  const plan=(width,height,items,occupied=0)=>view.calendarDayProjection(width,height,items,occupied);
  const all=view.monthSchedule(six,[],false).entries;
  assert.equal(plan(720,120,all).capacity,3);
  assert.equal(plan(338,131.5,all).capacity,3);
  assert.equal(plan(338,120,all).capacity,2);
  assert.equal(plan(338,120,all.slice(0,3)).capacity,3);
  assert.equal(plan(338,132,all,1).capacity,2);
  const mixed=view.monthSchedule(six,[1,2,3,4].map(id=>({id})),false).entries;
  assert.deepEqual(plan(338,132,mixed),{capacity:3,footer:true});
  assert.deepEqual(view.monthRemainder(mixed,3),{display:'+7',label:'另有 6 项 · 截止 1'});
  assert.equal(plan(1100,132,all).footer,false);
});

test('Calendar overflow uses a single +N for the clickable list in both languages',()=>{
  const mixed=view.monthSchedule(six,[{id:1},{id:2},{id:3},{id:4}],false).entries;
  assert.deepEqual(view.monthRemainder(mixed,0),{display:'+10',label:'另有 6 项 · 截止 4'});
  assert.deepEqual(view.monthRemainder(mixed.slice(0,4),2),{display:'+2',label:'截止 2'});
  assert.deepEqual(view.calendarDayProjection(980,120,mixed,0),{capacity:3,footer:false});
  assert.equal(view.calendarDayProjection(980,120,Array(105).fill(mixed[0]),0).footer,true);
  view.setUiLanguage('en');
  try {
    assert.deepEqual(view.monthRemainder(mixed,3),{display:'+7',label:'6 more · 1 due'});
  } finally { view.setUiLanguage('zh-CN'); }
});
