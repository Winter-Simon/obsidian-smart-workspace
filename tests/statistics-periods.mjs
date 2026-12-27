import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';
const lib=await runtime(['render/statistics-data','render/statistics-picker','notes/writing-history','render/v1-insights']);
const period=(start,end)=>({start,end});
const yearEnd=period('2026-12-31','2027-01-02');
test('Date picker supports single days, crossing years, editing either edge and discarding the draft',()=>{
  const initial=period('2026-12-01','2026-12-10');
  const draft=lib.periodDraft(initial);
  draft.pick('2027-01-02');
  assert.equal(draft.end,undefined);
  assert.equal(draft.edge,'end');
  assert.deepEqual(draft.preview('2026-12-31'),yearEnd);
  assert.equal(draft.end,undefined);
  draft.pick('2026-12-31');
  assert.deepEqual(draft.preview(),yearEnd);
  draft.edit('start');
  draft.pick('2027-01-03');
  assert.deepEqual(draft.preview(),period('2027-01-02','2027-01-03'));
  draft.edit('end');
  draft.pick('2027-01-02');
  assert.deepEqual(draft.preview(),period('2027-01-02','2027-01-02'));
  draft.pick('2026-12-09');
  draft.pick('2026-12-09');
  assert.deepEqual(draft.preview(),period('2026-12-09','2026-12-09'));
  assert.deepEqual(initial,period('2026-12-01','2026-12-10'));
});
test('Date picker month navigation clamps leap days, year boundaries and the last available day',()=>{
  const move=(date,direction)=>lib.moveStatisticsMonth(date,direction,'2028-05-03');
  assert.equal(move('2028-03-31',-1),'2028-02-29');
  assert.equal(move('2027-01-31',1),'2027-02-28');
  assert.equal(move('2028-01-01',-1),'2027-12-01');
  assert.equal(move('2027-12-31',1),'2028-01-31');
  assert.equal(move('2028-04-20',1),'2028-05-03');
  assert.equal(move('1000-01-01',-1),'1000-01-01');
});
test('Date shortcuts stop today, custom periods span years and weeks begin on Monday',()=>{
  assert.deepEqual(lib.statisticsShortcuts('2027-01-02'),[
    period('2026-12-28','2027-01-02'),period('2027-01-01','2027-01-02'),
    period('2026-12-01','2026-12-31'),period('2027-01-01','2027-01-02')]);
  assert.equal(lib.statisticsShortcuts('2028-03-04')[2].end,'2028-02-29');
  assert.deepEqual(lib.previousPeriod(yearEnd),period('2026-12-28','2026-12-30'));
  assert.equal(lib.validPeriod(yearEnd,'2027-01-02'),true);
  for(const p of [period('2027-01-03','2027-01-03'),period('2026-02-29','2026-03-01'),
      period('','2026-12-01'),period('2027-01-01','2026-12-31')]) assert.equal(lib.validPeriod(p,'2027-01-02'),false);
});
test('A drilldown returns to the most recent multi-day range and preserves the chosen heatmap year',()=>{
  const rolling={range:period('2026-11-28','2026-12-27'),year:2026,rolling:true};
  const custom={range:period('2025-12-11','2026-12-27'),year:2025,rolling:false};
  const day={range:period('2026-12-10','2026-12-10'),year:2026,rolling:false};
  assert.deepEqual(lib.rangeToRestore(custom,rolling),custom);
  assert.deepEqual(lib.rangeToRestore(day,custom),custom);
  assert.deepEqual(lib.rangeToRestore(rolling),rolling);
  assert.equal(lib.previousPeriod(period('1000-01-01','2026-12-27')),undefined);
  assert.equal(lib.previousPeriod(day.range),undefined);
});

test('Completed todo identity and local completion date are shared with review, including unscheduled items',()=>{
  const task=(id,stamp,extra={})=>({todoId:id,completed:true,completedAt:stamp,scheduledDate:null,title:id,...extra});
  const a=task('a','2027-01-01T00:00:00');
  const index=lib.indexStatisticsTasks([a,a,task('b','2027-01-01T13:00:00',{scheduledDate:'2026-12-31'}),
    task('c','2027-01-01T11:10:00',{deleted:true}),task('d','invalid')],yearEnd);
  const metric=lib.taskSeries(index);
  assert.deepEqual(metric.summary(yearEnd),{days:3,total:2,average:2/3});
  assert.equal(metric.dailyPeak(yearEnd),2);
  assert.equal(metric.dailyPeak(period('2027-01-02','2027-01-02')),0);
  assert.equal(metric.valueAt('2026-12-31'),0);
});
test('Writing totals deduplicate paths while the average sums daily distinct notes, including covered empty days',()=>{
  const doc=(path,days)=>({path,removed:false,days});
  const history={from:'2026-12-31',files:[
    doc('one.md',{'2026-12-31':[4,7],'2027-01-02':[3,0]}),
    doc('two.md',{'2026-12-31':[6,0]})]};
  const index=lib.indexWriting(history,false);
  const books=lib.writingSeries(index,true);
  assert.deepEqual(books.summary(yearEnd),{days:3,total:2,average:1});
  assert.deepEqual(books.summary(period('2026-11-30','2027-01-02')),books.summary(yearEnd));
  assert.deepEqual(books.summary(period('2026-11-01','2026-11-30')),{days:0,total:null,average:null});
  assert.equal(books.valueAt('2026-12-30'),null);
  assert.equal(books.valueAt('2027-01-01'),0);
  assert.equal(books.dailyPeak(yearEnd),2);
  assert.equal(books.dailyPeak(period('2026-12-01','2026-12-30')),null);
  assert.equal(books.dailyPeak(period('2027-01-01','2027-01-01')),0);
  assert.equal(lib.writingSeries(index,false).dailyPeak(period('2026-01-01','2027-01-31')),10);
  assert.equal(lib.writingSeries(lib.indexWriting(history,true),false).dailyPeak(yearEnd),17);
  assert.deepEqual(lib.writingSeries(index,false).summary(yearEnd),{days:3,total:13,average:13/3});
});
test('Daily, weekly and calendar month bins use the same previous-period offsets, including partial bins',()=>{
  const index=lib.indexWriting({from:'2026-12-31',files:[
    {path:'1.md',removed:false,days:{'2026-12-31':[9,0],'2027-01-02':[3,0]}}]},false);
  const metric=lib.writingSeries(index,false);
  const series=(start,end,width=350)=>lib.statisticsTrendBins(metric,period(start,end),width,true);
  const daily=series('2026-12-29','2027-01-02');
  assert.deepEqual(daily.bins.map(b=>b.value),[null,null,9,0,3]);
  assert.ok(daily.bins.every(b=>b.prior===null));
  const ninety=series('2026-12-31','2027-03-30');
  assert.equal(ninety.grain,'day');
  assert.equal(ninety.bins.length,90);
  const short=series('2026-12-31','2027-03-31');
  assert.equal(short.grain,'week');
  assert.equal(short.bins[0].value,12/7);
  assert.equal(short.bins.at(-1).end,'2027-03-31');
  assert.equal(series('2026-12-31','2027-02-10',1100).grain,'day');
  const months=series('2026-12-24','2027-07-02');
  assert.equal(months.grain,'month');
  assert.equal(months.bins[0].value,9);
  assert.equal(months.bins[1].value,3/31);
  assert.equal(months.bins.at(-1).end,'2027-07-02');
  assert.ok(series('1200-01-01','2027-07-02').bins.length<150);
});
test('Effective focus uses confirmed sessions only and splits at local midnight',()=>{
  const start=+new Date('2026-12-31T23:59:20'), end=start+120000;
  const session={id:'f1',source:{kind:'free'},status:'completed',startedAt:start,endedAt:end,subject:'A',
    segments:[{kind:'focus',startedAt:start,endedAt:end,actualSeconds:120,pauses:[]}]};
  const metric=lib.focusSeries(lib.indexStatisticsFocus([session,session,{...session,id:'f2',status:'cancelled'}],yearEnd));
  assert.equal(metric.valueAt('2026-12-31'),40);
  assert.equal(metric.valueAt('2027-01-01'),80);
  assert.deepEqual(metric.summary(yearEnd),{days:3,total:120,average:40});
  assert.equal(metric.dailyPeak(yearEnd),80);
});

test('Daily high is independent of month averaging and counts each note only once per day',()=>{
  const files=['A','B','C'].map((path,i)=>({path:path+'.md',removed:false,days:{
    [i===2?'2027-01-02':'2027-01-01']:[i+1,0],
  }}));
  const notes=lib.writingSeries(lib.indexWriting({from:'2027-01-01',files},false),true);
  const range=period('2026-12-31','2027-12-31');
  assert.equal(notes.summary(range).total,3);
  assert.equal(lib.statisticsTrendBins(notes,range,360,false).bins[1].value,3/31);
  assert.equal(notes.dailyPeak(range),2);
});

test('Sparse averages remain distinguishable from observed zero and from missing coverage',async()=>{
  const { amountText, setUiLanguage }=await runtime(['render/statistics-format','i18n/language']);
  assert.equal(amountText('tasks',0),'0 项');
  assert.equal(amountText('tasks',3/426),'<0.01 项');
  assert.equal(amountText('documents',1/30),'0.03 篇');
  assert.equal(amountText('characters',1/5),'0.2 字');
  assert.equal(amountText('focus',0.1),'<1 秒');
  assert.equal(amountText('focus',3661,true),'01:01:01');
  assert.equal(amountText('focus',3600,true),'1 小时');
  assert.equal(amountText('focus',1381,true),'23 分 1 秒');
  assert.notEqual(amountText('tasks',null),amountText('tasks',0));
  setUiLanguage('en');
  assert.equal(amountText('characters',1234567,true),'1,234,567');
  assert.equal(amountText('characters',1234567),'1,234,567 characters');
  assert.equal(amountText('documents',1),'1 note');
  assert.equal(amountText('tasks',1),'1 item');
  assert.equal(amountText('characters',1),'1 character');
  assert.equal(amountText('characters',2),'2 characters');
});
