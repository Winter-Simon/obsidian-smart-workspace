import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';
const { habitDashboard, habitWeeks, normalizeHabitRule } = await runtime(['habits/dashboard-data','habits/model']);
const today='2027-01-03';
const goal={kind:'boolean'};
const plan=(rule={kind:'daily'},from='2026-12-28',lifecycle='active')=>({from,rule:normalizeHabitRule(rule,from),lifecycle,goal});
const habit=(habitId,...revisions)=>({habitId,revisions,name:habitId,icon:'book'});
const done=(habitId,date,value=1)=>({habitId,date,value});
const days=['2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01','2027-01-02'];
const cycle=habit('read',plan());
const walk=habit('walk',plan({kind:'weekly',weekdays:[1,3,6]}));
const quantity=habit('run',{...plan(),goal:{kind:'quantity',target:5,unit:'km'}});
const projection=(definitions,records)=>habitDashboard({definitions,records,revision:1,schemaVersion:1},today);

test('Today, history and streak agree before, after and after undoing a check-in',()=>{
  const all=[cycle,quantity,walk,habit('a',plan()),habit('b',plan())];
  const records=days.map(d=>done('read',d));
  for(const checked of [false,true,false]){
    const data=projection(all,checked?[...records,done('read',today)]:records);
    assert.deepEqual(data.total(today),{completed:+checked,due:4});
    assert.deepEqual(data.streak('read',today),{count:6+checked,daily:true});
    assert.deepEqual(data.total('2026-12-27'),{completed:0,due:0});
    assert.deepEqual(data.total('2027-01-04'),{completed:0,due:0});
  }
});

test('Scheduled dates alone determine the streak. A partial day is not a check-in',()=>{
  const records=days.filter((_,i)=>[0,2,5].includes(i)).map(d=>done('walk',d));
  const data=projection([walk,quantity],[...records,...days.map(d=>done('run',d,6)),done('run',today,3)]);
  assert.deepEqual(data.streak('walk',today),{count:3,daily:false});
  assert.deepEqual(data.streak('run',today),{count:6,daily:true});
  assert.deepEqual(data.total(today),{completed:0,due:1});
  assert.equal(data.cell('run',today).status,'partial');
  assert.equal(projection([walk],records.filter((_,i)=>i!==1)).streak('walk',today).count,1);
  assert.deepEqual(data.total(days[2]),{completed:2,due:2});
});
test('Past weeks, pauses, backfills and revisions use the rule in effect that day',()=>{
  const h=habit('books',plan(),plan({},days[2],'paused'),plan({kind:'interval-days',interval:1},days[4]));
  const records=[0,1,4,5].map(i=>done('books',days[i]));
  const d=projection([h],records);
  assert.equal(d.total(days[3]).due,0);
  assert.equal(d.streak('books',days[2]).count,2);
  assert.deepEqual(d.streak('books',today),{count:4,daily:true});
  assert.equal(projection([h],records.slice(0,-1)).streak('books',today).count,0);
  assert.equal(d.streak('books','2027-01-10').count,4);
  assert.equal(d.total('2026-12-28').completed,1);
});
test('History uses the available width',()=>{
  assert.deepEqual([880,725,724,550,549,425,380].map(habitWeeks),[52,52,40,40,30,30,22]);
});
