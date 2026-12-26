import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runtime } from './support/runtime.mjs';

const sw = await runtime(['render/v1-insights','data/project-metric-chart','data/project-context-files']);
const bounds = {start:'2026-01-01',end:'2026-12-26'};
const day = (date, id) => ({completed:true,completedAt:date+'T12:00:00',todoId:id,title:'任务'+id});
const window = sw.statisticsTrendWindow(bounds.end,'month');

test('Execution distinguishes dates from completions, ignores invalid and removed records, and keeps older names',()=>{
  const index = rows => sw.indexStatisticsTasks(rows,bounds).completedByDay;
  const overview = rows => sw.executionOverview(index(rows), window);
  const ignored = [day('bad','0'),{...day(bounds.end,'1'),deleted:true},{...day(bounds.end,'2'),completed:false}];
  assert.equal(overview(ignored).kind,'empty');
  const one = day('2026-11-03','3'), two = day('2026-11-03','4');
  assert.deepEqual(overview([one]),{kind:'one',date:'2026-11-03',count:1});
  assert.deepEqual(overview([one,two,...ignored]),{kind:'one',date:'2026-11-03',count:2});
  assert.deepEqual(index([one,two]).get('2026-11-03').map(x=>x.title),['任务3','任务4']);
  assert.deepEqual(overview([one,day(bounds.end,'5')]),{kind:'one',date:bounds.end,count:1});
  assert.equal(overview([day('2026-12-25','6'),day(bounds.end,'7')]).kind,'trend');
  assert.equal(overview([one,day('2026-02-12','8')]).kind,'emptyRange');
});
test('Completion axes always use integer ticks and include zero and the observed maximum',()=>{
  for(const max of [1,2,3,5,6,12,127,365,9999]){
    const scale=sw.completionScale([0,max]);
    assert.equal(scale.ticks[0],0);
    assert.ok(scale.max>=max && scale.ticks.at(-1)>=max && scale.ticks.length<=7);
    assert.ok(scale.ticks.every(Number.isInteger));
    assert.equal(new Set(scale.ticks).size,scale.ticks.length);
  }
});
test('Project notes ignore empty templates, retain meaningful headings and honor explicit choices',()=>{
  const legacy=sw.contextMarkdown('project-old');
  for(const body of ['', '  \n', '# 上下文\n', '# 项目正文\n', '# Note\n'])assert.equal(sw.contextExcerpt(legacy+body),'');
  assert.equal(sw.contextExcerpt(legacy+'# 上下文\n\n今天去量尺寸。'),'今天去量尺寸。');
  assert.equal(sw.contextExcerpt(legacy+'# 厨房尺寸'),'厨房尺寸');
  assert.equal(sw.projectNotesCollapsed(undefined,false),true);
  assert.equal(sw.projectNotesCollapsed(undefined,true),false);
  assert.equal(sw.projectNotesCollapsed(true,true),true);
  assert.equal(sw.projectNotesCollapsed(false,false),false);
});
