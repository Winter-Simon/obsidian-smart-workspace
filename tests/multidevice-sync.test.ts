import test from "node:test";
import assert from "node:assert/strict";
import { FocusStore } from "../src/focus/store.ts";
import { DEFAULT_FOCUS_PLAN, type FocusSession, type ActiveFocusState } from "../src/focus/types.ts";
import { InteractionTraceService, readRecentInteractionTrace, INTERACTION_TRACE_FOLDER } from "../src/data/interaction-trace.ts";
import { DailySyncConflictError, mergeDailyValue } from "../src/data/daily-sidecar-merge.ts";

class SharedAdapter {
  files = new Map<string, string>();
  directories = new Set<string>();
  async exists(path: string) { return this.files.has(path) || this.directories.has(path); }
  async read(path: string) { const val=this.files.get(path); if(val === undefined) throw Error("missing"); return val; }
  async write(path: string, text: string) { this.files.set(path, text); }
  async append(path: string, text: string) { this.files.set(path, (this.files.get(path) ?? "") + text); }
  async mkdir(path: string) { this.directories.add(path); }
  async remove(path: string) { this.files.delete(path); }
  async list(dir: string) {
    const child=(path:string)=>path.startsWith(dir+"/") && !path.slice(dir.length+1).includes("/");
    return {
      files:[...this.files.keys()].filter(child),
      folders:[...this.directories].filter(child)
    };
  }
}
const started=Date.parse("2026-10-09T12:00:00+08:00");
function session(id:string, n:number): FocusSession {
  return {
    schemaVersion:1,id,startedAt:started+n*1000,endedAt:started+n*1000+150000,
    status:"completed",subject:"TEST",source:{kind:"free"},plan:DEFAULT_FOCUS_PLAN,segments:[],
    effectiveFocusSeconds:150,breakSeconds:0,pausedSeconds:0,pauseCount:0,note:"",
    journal:{startLogged:true,endLogged:true}
  };
}
test("two devices archive distinct Focus sessions without ever rewriting a common monthly JSON", async()=>{
  const adapter=new SharedAdapter();
  const a=new FocusStore(adapter,()=> "device-aaaa");
  const b=new FocusStore(adapter,()=> "device-bbbb");
  const legacy=session("legacy-session-01",0);
  adapter.directories.add(".smart-workspace");
  adapter.directories.add(".smart-workspace/focus");
  adapter.directories.add(".smart-workspace/focus/sessions");
  adapter.files.set(".smart-workspace/focus/sessions/2026-10.json",JSON.stringify({schemaVersion:1,sessions:[legacy]}));
  const before=adapter.files.get(".smart-workspace/focus/sessions/2026-10.json");
  await Promise.all([a.archive(session("from-device-a",1)),b.archive(session("from-device-b",2))]);
  const history=await b.history();
  assert.deepEqual(history.map(x=>x.id).sort(),["from-device-a","from-device-b","legacy-session-01"].sort());
  assert.equal(adapter.files.get(".smart-workspace/focus/sessions/2026-10.json"),before);
  const individual=[...adapter.files.keys()].filter(p=>p.includes("/sessions/2026-10/"));
  assert.equal(individual.length,2);
  await a.remove(session("from-device-a",1));
  assert.deepEqual((await b.history()).map(x=>x.id).sort(),["from-device-b","legacy-session-01"].sort());
});
test("active Focus state is private to each device and not a shared sync filename",async()=>{
  const adapter=new SharedAdapter();
  const a=new FocusStore(adapter,()=> "device-aaaa");
  const b=new FocusStore(adapter,()=> "device-bbbb");
  const st:ActiveFocusState={schemaVersion:1,session:session("from-device-a",3),phase:null,lastHeartbeatAt:started,recoveryRequired:false};
  await a.saveActive(st);
  assert.equal((await a.active())?.session.id,"from-device-a");
  assert.equal(await b.active(),null);
  assert.equal(adapter.files.has(".smart-workspace/focus/active.json"),false);
});
test("two devices' trace files coexist and reader combines old and new formats",async()=>{
  const adapter=new SharedAdapter();
  const now=Date.parse("2026-10-09T19:00:00+08:00");
  const a=new InteractionTraceService(adapter as never,()=>true,()=>now,()=> "device-aaaa");
  const b=new InteractionTraceService(adapter as never,()=>true,()=>now,()=> "device-bbbb");
  await a.initialize();await b.initialize();
  a.trace({event:"surface-open",surface:"workspace:dispatch",category:"navigation"});
  b.trace({event:"surface-open",surface:"workspace:review",category:"navigation"});
  await Promise.all([a.flush(),b.flush()]);
  const files=[...adapter.files.keys()].filter(p=>p.startsWith(INTERACTION_TRACE_FOLDER+"/"));
  assert.equal(files.length,2);
  assert.ok(files.every(p=>p.includes("2026-10-device-")));
  adapter.files.set(INTERACTION_TRACE_FOLDER+"/2026-09.jsonl",JSON.stringify({v:1,timestamp:"2026-09-30T12:00:00.000Z",event:"surface-open",surface:"settings",category:"navigation"})+"\n");
  const merged=await readRecentInteractionTrace(adapter as never,30,now+10000);
  assert.deepEqual(merged.map(x=>x.surface).sort(),["settings","workspace:dispatch","workspace:review"].sort());
});
test("independent daily task IDs merge but divergent edits to the same task fail closed",()=>{
  const base={date:"2026-10-09",dailyTodos:[{id:"A",completed:false}],mainline:undefined};
  const deviceA={...base,dailyTodos:[{id:"A",completed:false},{id:"B",completed:false}]};
  const deviceB={...base,dailyTodos:[{id:"A",completed:true}]};
  const merged=mergeDailyValue(base,deviceA,deviceB) as typeof base;
  assert.equal(merged.dailyTodos.length,2);
  assert.equal(merged.dailyTodos.find(x=>x.id==="A")?.completed,true);
  const sameA={...base,dailyTodos:[{id:"A",completed:true}]};
  const sameB={...base,dailyTodos:[{id:"A",completed:"deferred" as unknown as boolean}]};
  assert.throws(()=>mergeDailyValue(base,sameA,sameB),DailySyncConflictError);
});
test("two independent Project Todo references survive a concurrent daily merge", () => {
  const base = { date: "2026-10-09", projectTodoRefs: [] as Array<{ projectPath: string; scheduleDate: string; stableId: string }> };
  const a = { ...base, projectTodoRefs: [{ projectPath: "项目/A.md", scheduleDate: base.date, stableId: "same-stable-id" }] };
  const b = { ...base, projectTodoRefs: [{ projectPath: "项目/B.md", scheduleDate: base.date, stableId: "same-stable-id" }] };
  const result = mergeDailyValue(base, a, b) as typeof base;
  assert.deepEqual(result.projectTodoRefs.map(x => x.projectPath).sort(), ["项目/A.md", "项目/B.md"]);
});
