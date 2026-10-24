import assert from "node:assert/strict";
import test from "node:test";
import { linkedFocusMetricRecords, linkedFocusMetricRecordsByProject, eligibleFocusMetric, uniqueFocusMetricId, focusMetricForProjectAction } from "../src/data/project-focus-time.ts";
import { FocusStore } from "../src/focus/store.ts";
import type { FocusSession } from "../src/focus/types.ts";
import type { NumericMetricDefinition } from "../src/data/project-metrics.ts";
import { evaluateNumericMetric, parseProjectMetricDefinitions, serializeProjectMetricDefinitions } from "../src/data/project-metrics.ts";

const metric: NumericMetricDefinition = {
  id:"study-time",name:"总学习时长",dataKind:"record",unit:"h",required:true,current:null,
  aggregate:"sum",window:{kind:"all-history"},comparator:">=",target:10,targetMax:null,
  sustain:1,sampleFrequency:"manual",legacy:false,baseline:0,weight:1,
  needsBaselineConfirmation:false,focusAutoTrack:true
};
function session(id:string, startedAt:number, endedAt:number, extras: Partial<FocusSession> = {}):FocusSession {
  return {
    schemaVersion:1,id,startedAt,endedAt,status:"completed",subject:"角动量",
    source:{kind:"project",projectId:"project-quantum",metricId:"study-time"},
    plan:{mode:"stopwatch",classicMinutes:25,focusMinutes:25,shortBreakMinutes:5,longBreakMinutes:15,longBreakEvery:2,autoStartBreak:false,autoStartNextFocus:false},
    segments:[{kind:"focus",startedAt,endedAt,plannedSeconds:null,actualSeconds:(endedAt-startedAt)/1000,pauses:[]}],
    effectiveFocusSeconds:(endedAt-startedAt)/1000,breakSeconds:0,pausedSeconds:0,pauseCount:0,note:"",
    journal:{startLogged:true,endLogged:true},...extras
  };
}
test("linked Focus seconds supplement manually entered hours without rewriting either owner",()=>{
  const start=new Date(2026,9,12,9).getTime();
  const sessions=[session("s1",start,start+25*60000),session("s2",start+25*60000,start+50*60000)];
  const records=linkedFocusMetricRecords("project-quantum",[metric],sessions);
  assert.equal(records.length,1);
  assert.ok(Math.abs(records[0].value-50/60)<1e-9);
  const completed=evaluateNumericMetric(metric,[{metricId:metric.id,date:"2026-10-12",value:1,note:"人工补录",line:1},...records],"2026-10-12");
  assert.ok(Math.abs(completed.value!- (1+50/60))<1e-9);
  assert.equal(completed.satisfied,false);
});
test("paused and break intervals never enter the automatic contribution",()=>{
  const at=new Date(2026,9,12,10).getTime();
  const s=session("s3",at,at+60*60000,{effectiveFocusSeconds:1800,segments:[
    {kind:"focus",startedAt:at,endedAt:at+45*60000,actualSeconds:30*60,plannedSeconds:null,pauses:[{start:at+10*60000,end:at+25*60000}]},
    {kind:"short-break",startedAt:at+45*60000,endedAt:at+60*60000,actualSeconds:15*60,plannedSeconds:15*60,pauses:[]}
  ]});
  assert.ok(Math.abs(linkedFocusMetricRecords("project-quantum",[metric],[s])[0].value-.5)<1e-9);
});
test("discarded, unbound, wrong-project, sub-minute sessions and duplicates never inflate",()=>{
  const at=new Date(2026,9,12,10).getTime();
  const valid=session("same-id",at,at+10*60000);
  const discarded=session("discarded",at,at+20*60000,{status:"discarded"});
  const unbound=session("no-metric",at,at+20*60000,{source:{kind:"project",projectId:"project-quantum"}});
  const other=session("wrong-project",at,at+20*60000,{source:{kind:"project",projectId:"other",metricId:"study-time"}});
  const tiny=session("short",at,at+30000,{effectiveFocusSeconds:30});
  const rows=linkedFocusMetricRecords("project-quantum",[metric],[valid,valid,discarded,unbound,other,tiny]);
  assert.equal(rows.length,1);
  assert.ok(Math.abs(rows[0].value-10/60)<1e-9);
});
test("simultaneous devices' overlapping focus intervals count once",()=>{
  const at=new Date(2026,9,12,10).getTime();
  const rows=linkedFocusMetricRecords("project-quantum",[metric],[
    session("device1",at,at+40*60000),session("device2",at+20*60000,at+60*60000)
  ]);
  assert.ok(Math.abs(rows[0].value-1)<1e-9);
});
test("linked metric is opt-in, explicit, and uniquely selected",()=>{
  assert.equal(eligibleFocusMetric({...metric,focusAutoTrack:false}),false);
  assert.equal(eligibleFocusMetric({...metric,unit:"次"}),false);
  assert.equal(uniqueFocusMetricId([metric]),metric.id);
  assert.equal(uniqueFocusMetricId([metric,{...metric,id:"another"}]),undefined);
});
test("Today scheduled time quota starts Focus with its exact metric even in multi-metric project", () => {
  const study={...metric,id:"study",name:"理论学习"};
  const lab={...metric,id:"lab",name:"实验",unit:"min"};
  const metrics=[study,lab];
  assert.equal(uniqueFocusMetricId(metrics),undefined);
  assert.equal(focusMetricForProjectAction(metrics,{kind:"metric-quota",metricId:"study"}),"study");
  assert.equal(focusMetricForProjectAction(metrics,{kind:"metric-quota",metricId:"lab"}),"lab");
  assert.equal(focusMetricForProjectAction(metrics,{kind:"metric-record",metricId:"lab"}),"lab");
  assert.equal(focusMetricForProjectAction(metrics,{kind:"checklist"}),undefined);
  assert.equal(focusMetricForProjectAction(metrics,{kind:"metric-quota",metricId:"unknown"}),undefined);
  assert.equal(focusMetricForProjectAction(metrics,{kind:"metric-quota",metricId:"count"}),undefined);
  assert.equal(focusMetricForProjectAction([...metrics,{...metric,id:"count",unit:"次",focusAutoTrack:false}],{kind:"metric-quota",metricId:"count"}),undefined);
  assert.equal(focusMetricForProjectAction([study],{kind:"metric-quota",metricId:"unknown"}),"study");
});
test("Focus attribution flag survives project metric serialization without altering old metrics",()=>{
  const record=serializeProjectMetricDefinitions([metric])[0];
  assert.equal(record["Focus自动累计"],true);
  const parsed=parseProjectMetricDefinitions({projectMetrics:[record]});
  assert.equal(parsed[0]?.focusAutoTrack,true);
  const legacy=serializeProjectMetricDefinitions([{...metric,id:"manual",focusAutoTrack:false}])[0];
  assert.equal(legacy["Focus自动累计"],undefined);
});
test("cross-midnight focus projects separate day records",()=>{
  const at=new Date(2026,9,12,23,45).getTime();
  const rows=linkedFocusMetricRecords("project-quantum",[metric],[session("overnight",at,at+30*60000)]);
  assert.deepEqual(rows.map(r=>r.date),["2026-10-12","2026-10-13"]);
  assert.ok(rows.every(r=>Math.abs(r.value-.25)<1e-9));
});
test("batched projection partitions once and applies last identity revision globally",()=>{
  const at=new Date(2026,9,12,9).getTime();
  const otherMetric={...metric,id:"lab-time",name:"实验时长",unit:"min"};
  const projects=[{stableId:"project-quantum",metrics:[metric,otherMetric]},{stableId:"lab-project",metrics:[otherMetric]}];
  const original=session("revision",at,at+30*60000);
  const changed=session("revision",at,at+20*60000,{source:{kind:"project",projectId:"lab-project",metricId:"lab-time"},effectiveFocusSeconds:20*60,segments:[
    {kind:"focus",startedAt:at,endedAt:at+20*60000,plannedSeconds:null,actualSeconds:20*60,pauses:[]}
  ]});
  const extra=session("extra",at+30*60000,at+60*60000,{source:{kind:"project",projectId:"project-quantum",metricId:"lab-time"}});
  const result=linkedFocusMetricRecordsByProject(projects,[original,extra,changed]);
  assert.equal(result.get("lab-project")?.[0].value,20);
  assert.equal(result.get("project-quantum")?.length,1);
  assert.equal(result.get("project-quantum")?.[0].metricId,"lab-time");
  assert.equal(result.get("project-quantum")?.[0].value,30);
});

test("automatic rows follow archive revisions and tombstone deletion without persisted increments",async()=>{
  class Adapter {
    files=new Map<string,string>();folders=new Set<string>();
    async exists(path:string){return this.files.has(path)||this.folders.has(path)}
    async read(path:string){const text=this.files.get(path);if(text===undefined)throw Error("missing");return text}
    async write(path:string,value:string){this.files.set(path,value)}
    async mkdir(path:string){this.folders.add(path)}
    async list(path:string){return {files:[...this.files.keys()].filter(key=>key.startsWith(path+"/")),folders:[]}}
  }
  const store=new FocusStore(new Adapter());
  const at=new Date(2026,9,12,9).getTime();
  const before=session("history-edit",at,at+50*60000);
  await store.archive(before);
  const rows=()=>store.history().then(history=>linkedFocusMetricRecordsByProject([{stableId:"project-quantum",metrics:[metric]}],history).get("project-quantum")??[]);
  assert.ok(Math.abs((await rows())[0].value-50/60)<1e-9);
  const revised=session("history-edit",at,at+20*60000);
  await store.archive(revised);
  assert.ok(Math.abs((await rows())[0].value-20/60)<1e-9);
  await store.remove(revised);
  assert.deepEqual(await rows(),[]);
});
