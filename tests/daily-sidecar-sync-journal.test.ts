import test from "node:test";
import assert from "node:assert/strict";
import { appendDailyJournal, dailyJournalRevisionToken, readDailyJournal } from "../src/data/daily-sidecar-journal.ts";
import { DailySyncConflictError } from "../src/data/daily-sidecar-merge.ts";

class FakeAdapter {
  files = new Map<string,string>();
  dirs = new Set<string>();
  async exists(p:string){return this.files.has(p)||this.dirs.has(p);}
  async mkdir(p:string){this.dirs.add(p);}
  async write(p:string,s:string){this.files.set(p,s);}
  async read(p:string){const v=this.files.get(p);if(v===undefined)throw Error("missing");return v;}
  async list(p:string){return {files:[...this.files.keys()].filter(q=>q.startsWith(p+"/")&&!q.slice(p.length+1).includes("/")),folders:[...this.dirs].filter(q=>q.startsWith(p+"/")&&!q.slice(p.length+1).includes("/"))};}
}
const original={date:"2026-10-09",diaryPath:"日记/2026-10-09.md",dailyTodos:[{id:"T1",completed:false}],projectActions:[],closed:false};
test("two concurrent immutable daily revisions merge independent task/project changes",async()=>{
  const fs=new FakeAdapter();
  const branchA={...original,dailyTodos:[...original.dailyTodos,{id:"T2",completed:false}]};
  const branchB={...original,projectActions:[{id:"P1",status:"completed"}]};
  await appendDailyJournal(fs as never,original,branchA,[]);
  await appendDailyJournal(fs as never,original,branchB,[]);
  const view=await readDailyJournal(fs as never,original.date,original);
  assert.deepEqual(view?.state.dailyTodos.map(x=>x.id),["T1","T2"]);
  assert.deepEqual(view?.state.projectActions.map(x=>x.id),["P1"]);
  assert.equal(view?.heads.length,2);
  assert.equal(fs.files.has(".smart-workspace/daily/2026-10-09.json"),false);
});
test("concurrent conflicting versions of one task do not silently overwrite",async()=>{
  const fs=new FakeAdapter();
  await appendDailyJournal(fs as never,original,{...original,dailyTodos:[{id:"T1",completed:true}]},[]);
  await appendDailyJournal(fs as never,original,{...original,dailyTodos:[{id:"T1",completed:"deferred" as unknown as boolean}]},[]);
  await assert.rejects(()=>readDailyJournal(fs as never,original.date,original),DailySyncConflictError);
  assert.equal([...fs.files.keys()].length,2,"both branches preserved");
});
test("journal-only date replays from causal root, not lexicographically first late event", async () => {
  const disk = new FakeAdapter(), dir = ".smart-workspace/daily/changes/2026-10-09";
  disk.dirs.add(dir);
  const base = { ...original };
  const early = { ...base, gapSnapshot: { dayState: "no-commitment", finalized: false } };
  const later = { ...early, gapSnapshot: { ...early.gapSnapshot, dayState: "no-progress" } };
  const final = { ...later, gapSnapshot: { ...later.gapSnapshot, dayState: "progressed-no-record" } };
  const rows = [
    { id: "device-zzzzzzzzzzzz", parents: [] as string[], before: base, after: base },
    { id: "device-mmmmmmmmmmmm", parents: ["device-zzzzzzzzzzzz"], before: base, after: early },
    { id: "device-hhhhhhhhhhhh", parents: ["device-zzzzzzzzzzzz", "device-mmmmmmmmmmmm"], before: early, after: later },
    { id: "device-aaaaaaaaaaaa", parents: ["device-zzzzzzzzzzzz", "device-mmmmmmmmmmmm", "device-hhhhhhhhhhhh"], before: later, after: final }
  ];
  for (const row of rows)
    disk.files.set(`${dir}/${row.id}.json`, JSON.stringify({ schemaVersion: 1, device: "device", ...row }));
  const originalFiles = [...disk.files.entries()];
  const result = await readDailyJournal(disk as never, original.date, null);
  assert.equal(result?.state.gapSnapshot?.dayState, "progressed-no-record");
  assert.equal(result?.heads.length, 4);
  assert.deepEqual([...disk.files.entries()], originalFiles, "reading history must never rewrite the source");
});
test("a revision that depends on an unsynced parent must wait rather than erase history",async()=>{
  const fs=new FakeAdapter();
  await appendDailyJournal(fs as never,original,{...original,closed:true},["missing-parent"]);
  await assert.rejects(()=>readDailyJournal(fs as never,original.date,original),/缺失前置变更/);
});

test("legacy materialized snapshot after immutable finalization is not a false device conflict", async () => {
  const disk = new FakeAdapter();
  const open = { ...original, gapSnapshot: { version: 1, finalized: false, updatedAt: "2026-10-09T08:00:00Z" } };
  const first = await appendDailyJournal(disk as never, original, open, []);
  const finalized = { ...open, gapSnapshot: { ...open.gapSnapshot, finalized: true, updatedAt: "2026-10-09T21:00:00Z" } };
  await appendDailyJournal(disk as never, open, finalized, [first]);
  // Legacy is a later projection of the same finalized business state.
  const mirrored = { ...finalized, gapSnapshot: { ...finalized.gapSnapshot, updatedAt: "2026-10-11T07:39:49Z" } };
  const filesBefore = [...disk.files];
  const normal = await readDailyJournal(disk as never, original.date, mirrored);
  assert.equal((normal?.state as typeof finalized)?.gapSnapshot?.finalized, true);
  assert.equal(normal?.heads.length, 2);
  const preview = await readDailyJournal(disk as never, original.date, mirrored, { preview: true });
  assert.deepEqual(preview?.conflicts, []);
  assert.deepEqual([...disk.files], filesBefore, "replay must be strictly read-only");
});
test("different legacy business state still fails closed even if timestamps differ", async () => {
  const disk = new FakeAdapter();
  const open = { ...original, gapSnapshot: { version: 1, finalized: false, updatedAt: "2026-10-09T08:00:00Z" } };
  const first = await appendDailyJournal(disk as never, original, open, []);
  const finalized = { ...open, gapSnapshot: { ...open.gapSnapshot, finalized: true, updatedAt: "2026-10-09T21:00:00Z" } };
  await appendDailyJournal(disk as never, open, finalized, [first]);
  const tampered = { ...finalized, gapSnapshot: { ...finalized.gapSnapshot, updatedAt: "2026-10-11T07:39:49Z" },
    dailyTodos: [{ id: "T1", completed: true }] };
  await assert.rejects(() => readDailyJournal(disk as never, original.date, tampered), DailySyncConflictError);
  const preview = await readDailyJournal(disk as never, original.date, tampered, { preview: true });
  assert.ok((preview?.conflicts?.length ?? 0) > 0, "genuine business differences still appear in review");
});
test("sync watcher notices new immutable entries but ignores unrelated dates",async()=>{
  const disk = new FakeAdapter(), today=original.date, previous="2026-10-08";
  const first=await dailyJournalRevisionToken(disk as never,[today,previous]);
  await appendDailyJournal(disk as never,original,{...original,closed:true},[]);
  const second=await dailyJournalRevisionToken(disk as never,[today,previous]);
  assert.notEqual(first,second);
  assert.equal(second,await dailyJournalRevisionToken(disk as never,[today]));
  assert.equal("",await dailyJournalRevisionToken(disk as never,[previous]));
});
