import test from "node:test";
import assert from "node:assert/strict";
import type { App } from "obsidian";
import { buildProjectMigrationSnapshot, projectSidecarPath, readProjectSidecar, updateProjectSidecar } from "../src/data/project-storage.ts";
import { parseProjectTodoMarkdown } from "../src/data/project-progress.ts";
import { renameProjectTodo } from "../src/data/project-todo-edit.ts";
import { copyProjectTodoDisplayState, identifyProjectTodoDisplayItems, projectTodoOrdersFromState, projectTodoStateWithOrders, retireProjectTodoDisplayItem, saveProjectTodoDisplayState, waitForProjectTodoDisplaySave } from "../src/data/project-todo-display-state.ts";
import { moveProjectTodoDisplayItem, moveProjectTodoDisplayItemRelative, orderProjectTodoDisplayItems, projectTodoDisplayKey } from "../src/data/project-todo-order.ts";
import { enableSharedMachineJournal, listMachineSyncConflicts, resolveMachineSyncConflicts } from "../src/data/machine-sync-store.ts";
import { DailySyncConflictError } from "../src/data/daily-sidecar-merge.ts";
import { OptimisticSave } from "../src/utils/optimistic-save.ts";

class Adapter {
  files = new Map<string, string>(); dirs = new Set<string>(); fail = false;
  async exists(p: string) { return this.files.has(p) || this.dirs.has(p); }
  async read(p: string) { const value = this.files.get(p); if (value === undefined) throw Error(p); return value; }
  async write(p: string, s: string) { if (this.fail) throw Error("injected write failure"); this.files.set(p, s); }
  async mkdir(p: string) { this.dirs.add(p); }
  async list(p: string) { return { files: [...this.files.keys()].filter(x => x.startsWith(p + "/") && !x.slice(p.length + 1).includes("/")), folders: [...this.dirs].filter(x => x.startsWith(p + "/") && !x.slice(p.length + 1).includes("/")) }; }
}
const source = "# 项目\n- [ ] A <!-- sws:project-task:PT-A -->\n  - [ ] 子一\n  - [ ] 子二\n- [ ] B\n- [x] C\n## 日常待办\n- [ ] D\n";
function setup(journal = true) {
  const adapter = new Adapter(), snapshot = buildProjectMigrationSnapshot(source, "Projects/P.md", { projectId: "P" }); snapshot.sidecar.migration.status = "complete";
  const path = projectSidecarPath("P"), baseline = JSON.stringify(snapshot.sidecar);
  adapter.files.set(path, baseline);
  const app = { vault: { adapter } } as unknown as App;
  if (journal) enableSharedMachineJournal(adapter as never);
  return { app, adapter, path, baseline };
}
function sync(a: Adapter, b: Adapter) {
  for (const [key, value] of a.files) { if (b.files.has(key)) assert.equal(b.files.get(key), value); b.files.set(key, value); }
  for (const dir of a.dirs) b.dirs.add(dir);
}
function stateFor(content = source) {
  const items = parseProjectTodoMarkdown(content), state = copyProjectTodoDisplayState(); identifyProjectTodoDisplayItems(items, state);
  return { items, state, orders: projectTodoOrdersFromState(state) };
}

test("same task identities survive drag -> leave -> reopen -> plugin restart -> second device", async () => {
  const a = setup(), b = setup(), { items, state, orders } = stateFor();
  const pending = items.filter(x => !x.completed), before = pending.map(x => projectTodoDisplayKey(x, "root"));
  moveProjectTodoDisplayItemRelative(pending, "root", pending[2]!, pending[0]!, "before", orders, "root:pending");
  const after = orderProjectTodoDisplayItems(pending, "root", orders, "root:pending").map(x => projectTodoDisplayKey(x, "root"));
  assert.notDeepEqual(before, after);
  const saved = await saveProjectTodoDisplayState(a.app, "P", copyProjectTodoDisplayState(), projectTodoStateWithOrders(state, orders));
  for (const label of ["leave/reopen", "plugin restart"]) {
    const freshAdapter = new Adapter(); freshAdapter.files = new Map(a.adapter.files); freshAdapter.dirs = new Set(a.adapter.dirs); enableSharedMachineJournal(freshAdapter as never);
    const restored = (await readProjectSidecar({ vault: { adapter: freshAdapter } } as never, "P"))!.todoDisplay!;
    const reloaded = parseProjectTodoMarkdown(source); identifyProjectTodoDisplayItems(reloaded, restored);
    assert.deepEqual(orderProjectTodoDisplayItems(reloaded.filter(x => !x.completed), "root", projectTodoOrdersFromState(restored), "root:pending").map(x => projectTodoDisplayKey(x, "root")), after, label);
  }
  sync(a.adapter, b.adapter);
  assert.deepEqual((await readProjectSidecar(b.app, "P"))!.todoDisplay, saved);
  assert.equal(a.adapter.files.get(a.path), a.baseline, "legacy sidecar remains immutable under journal");
  assert.equal(source, "# 项目\n- [ ] A <!-- sws:project-task:PT-A -->\n  - [ ] 子一\n  - [ ] 子二\n- [ ] B\n- [x] C\n## 日常待办\n- [ ] D\n");
});

test("children and completed groups have independent orders; new/deleted rows and line shifts retain identities", async () => {
  const f = setup(), { items, state, orders } = stateFor(), parent = items[0]!, key = projectTodoDisplayKey(parent, "root");
  moveProjectTodoDisplayItem(parent.children, key, parent.children[1]!, "up", orders, `children:${key}`);
  moveProjectTodoDisplayItem(items.filter(x => !x.completed), "root", items[3]!, "up", orders, "root:pending");
  const stored = await saveProjectTodoDisplayState(f.app, "P", copyProjectTodoDisplayState(), projectTodoStateWithOrders(state, orders));
  const next = parseProjectTodoMarkdown("\n\n" + source.replace("- [ ] B\n", "").replace("- [x] C", "- [ ] C") + "- [ ] 新待办\n");
  identifyProjectTodoDisplayItems(next, stored);
  const ordered = orderProjectTodoDisplayItems(next, "root", projectTodoOrdersFromState(stored), "root:pending");
  assert.deepEqual(ordered.map(x => x.text), ["A", "D", "C", "新待办"]);
  assert.deepEqual(orderProjectTodoDisplayItems(next[0]!.children, key, projectTodoOrdersFromState(stored), `children:${key}`).map(x => x.text), ["子二", "子一"]);
});

test("rename retains existing canonical markers and sidecar-only identities", () => {
  const { items, state } = stateFor();
  const renamed = renameProjectTodo(source, items[0]!, "新名字");
  assert.equal(parseProjectTodoMarkdown(renamed)[0]!.stableId, "PT-A");
  const plain = items[1]!, id = plain.displayId!;
  state.identities[id]!.text = "新的 B";
  const next = parseProjectTodoMarkdown(renameProjectTodo(source, plain, "新的 B")); identifyProjectTodoDisplayItems(next, state);
  assert.equal(next[1]!.displayId, id);
});

test("deleting and recreating a plain task does not resurrect its old rank or child identities", () => {
  const { items, state } = stateFor();
  const oldId = items[1]!.displayId!;
  retireProjectTodoDisplayItem(items[1]!, state);
  const next = parseProjectTodoMarkdown(source); identifyProjectTodoDisplayItems(next, state);
  assert.notEqual(next[1]!.displayId, oldId);
  const childId = items[0]!.children[0]!.displayId!;
  retireProjectTodoDisplayItem(items[0]!, state);
  assert.equal(state.identities[childId]!.deleted, true);
});

test("offline sorts of different scopes merge, contradictory same-scope orders require explicit sync review", async () => {
  const a = setup(), b = setup(), c = setup();
  const initial = copyProjectTodoDisplayState();
  const x = copyProjectTodoDisplayState(), y = copyProjectTodoDisplayState();
  x.orders.root = { sequence: '["B","A","C"]' }; y.orders.children = { sequence: '["Y","X"]' };
  await saveProjectTodoDisplayState(a.app, "P", initial, x); await saveProjectTodoDisplayState(b.app, "P", initial, y);
  sync(a.adapter, b.adapter); const merged = (await readProjectSidecar(b.app, "P"))!.todoDisplay!;
  assert.equal(merged.orders.root!.sequence, x.orders.root.sequence); assert.equal(merged.orders.children!.sequence, y.orders.children.sequence);
  const z = copyProjectTodoDisplayState(); z.orders.root = { sequence: '["C","B","A"]' };
  await saveProjectTodoDisplayState(c.app, "P", initial, z); sync(c.adapter, b.adapter);
  await assert.rejects(readProjectSidecar(b.app, "P"), DailySyncConflictError);
  const conflicts = await listMachineSyncConflicts(b.adapter as never), conflict = conflicts[0]!;
  assert.ok(conflict.conflicts.some(x => x.field.endsWith('/sequence')));
  await resolveMachineSyncConflicts(b.adapter as never, conflict, Object.fromEntries(conflict.conflicts.map(x => [x.key, "incoming" as const])));
  assert.ok((await readProjectSidecar(b.app, "P"))!.todoDisplay);
});

test("concurrent local sidecar changes preserve unrelated fields and reject a stale scope", async () => {
  const f = setup(false), next = copyProjectTodoDisplayState(); next.orders.root = { sequence: '["B","A"]' };
  await Promise.all([saveProjectTodoDisplayState(f.app, "P", copyProjectTodoDisplayState(), next), updateProjectSidecar(f.app, "P", x => { x.description = "keep me"; })]);
  const stored = (await readProjectSidecar(f.app, "P"))!;
  assert.equal(stored.description, "keep me"); assert.deepEqual(stored.todoDisplay, next);
  const stale = copyProjectTodoDisplayState(); stale.orders.root = { sequence: '["A","B"]' };
  await assert.rejects(saveProjectTodoDisplayState(f.app, "P", copyProjectTodoDisplayState(), stale), DailySyncConflictError);
});

test("optimistic project order rolls back on failure and can retry without replacing a page", async () => {
  const f = setup(), initial = copyProjectTodoDisplayState(); let confirmed = initial, projection = initial; const errors: unknown[] = [];
  const owner = new OptimisticSave(initial, value => { projection = value; }, async value => { confirmed = await saveProjectTodoDisplayState(f.app, "P", confirmed, value); }, e => errors.push(e));
  const next = copyProjectTodoDisplayState(); next.orders.root = { sequence: '["B","A"]' };
  f.adapter.fail = true; const failed = owner.request(next); assert.deepEqual(projection, next); await failed;
  assert.deepEqual(projection, initial); assert.equal(errors.length, 1);
  f.adapter.fail = false; await owner.request(next); await waitForProjectTodoDisplaySave(f.app, "P");
  assert.deepEqual((await readProjectSidecar(f.app, "P"))!.todoDisplay, next);
});
