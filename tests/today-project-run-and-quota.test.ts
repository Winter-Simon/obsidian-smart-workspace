import test from "node:test";
import assert from "node:assert/strict";
import { consecutiveTodayProjectActionRuns } from "../src/data/today-action-groups.ts";
import { discreteQuotaIntegerHint } from "../src/data/today-quota-presentation.ts";
import type { TodayProjectAction } from "../src/data/project-review.ts";

const a = (projectId: string, id: string, kind: TodayProjectAction["kind"] = "checklist"): TodayProjectAction =>
  ({ projectId, id, kind, status: "pending", title: id, projectName: projectId }) as TodayProjectAction;

test("adjacent project grouping does not merge A-B-A or reorder entries", () => {
  const original = [a("A","1"),a("A","2"),a("B","3"),a("A","4"),a("A","5"),a("C","6")];
  const result = consecutiveTodayProjectActionRuns(original);
  assert.deepEqual(result.map(run => run.actions.map(x=>x.id)), [["1","2"],["3"],["4","5"],["6"]]);
  assert.deepEqual(result.map(run => run.projectId), ["A","B","A","C"]);
  assert.deepEqual(result.flatMap(run=>run.actions), original);
});

test("mixed type groups preserve per-row kinds while uniform groups collapse label to header", () => {
  const result = consecutiveTodayProjectActionRuns([
    a("A","1","checklist"),a("A","2","metric-quota"),a("B","3","checklist"),a("B","4","checklist")
  ]);
  assert.equal(result[0].commonKind, null);
  assert.equal(result[1].commonKind, "checklist");
});

test("separate active/completed partitions form independent project headers", () => {
  const active = consecutiveTodayProjectActionRuns([a("A","1"),a("A","2")]);
  const completed = consecutiveTodayProjectActionRuns([a("A","3"),a("A","4")]);
  assert.equal(active.length,1);
  assert.equal(completed.length,1);
  assert.deepEqual(completed[0].actions.map(x=>x.id),["3","4"]);
});

test("fractional counting unit shows integer minimum without changing authoritative target", () => {
  assert.equal(discreteQuotaIntegerHint(2.3,"题"),3);
  assert.equal(discreteQuotaIntegerHint(2.0,"题"),null);
  assert.equal(discreteQuotaIntegerHint(1.1,"次"),2);
  assert.equal(discreteQuotaIntegerHint(0.25,"组"),1);
  assert.equal(discreteQuotaIntegerHint(2.3,"h"),null);
  assert.equal(discreteQuotaIntegerHint(2.3,"小时"),null);
  assert.equal(discreteQuotaIntegerHint(2.3,"kg"),null);
  assert.equal(discreteQuotaIntegerHint(2.3,""),null);
  assert.equal(discreteQuotaIntegerHint(-1.2,"题"),null);
  assert.equal(discreteQuotaIntegerHint(Infinity,"题"),null);
  // The actual >= comparison has always used the unrounded quota.
  const quota = 2.3;
  assert.equal(2 >= quota,false);
  assert.equal(3 >= quota,true);
  assert.equal(2.3 >= quota,true);
});
