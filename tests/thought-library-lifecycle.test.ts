import test from "node:test";
import assert from "node:assert/strict";
import { thoughtFixture } from "./thought-fixture.ts";
import { loadThoughtLibrarySnapshots, mergeTemporaryDraftsIntoDiary } from "../src/data/temporary-drafts.ts";
import { THOUGHT_LIBRARY_FOLDER, THOUGHT_METADATA_FOLDER } from "../src/thoughts/library.ts";

test("a project tag belongs to cross-device thought metadata, not Markdown or a window registry", async () => {
  const f = thoughtFixture();
  const id = await f.workspace.create("2026-10-16", "科研思考", "project-stable-1", "量子力学");
  await f.workspace.open(id);
  f.workspace.edit(id, "旋转对称性对应角动量守恒。");
  await f.workspace.flush();
  const file = f.files.get(f.workspace.pathFor(id))!;
  assert.ok(file.path.startsWith(THOUGHT_LIBRARY_FOLDER + "/"));
  assert.equal((await f.app.vault.read(file)), "旋转对称性对应角动量守恒。");
  assert.equal(f.workspace.projectThoughts("project-stable-1")[0]?.thoughtId, id);
  assert.ok([...f.metadata.keys()].some((key) => key.startsWith(THOUGHT_METADATA_FOLDER)));
  assert.doesNotMatch((await f.app.vault.read(file)), /project-stable-1|thoughtId|projectId/);
  await f.workspace.shutdown();
  const next = f.recreate();
  await next.initialize();
  assert.equal(next.projectThoughts("project-stable-1")[0]?.thoughtId, id);
  await next.assignProject(id, null);
  assert.equal(next.projectThoughts("project-stable-1").length, 0);
  await next.shutdown();
});

test("duplicate metadata paths do not disable Thought listing or erase project links", async () => {
  const f = thoughtFixture();
  const id = await f.workspace.create("2026-10-18", "重复元数据恢复", "project-1", "测试项目");
  const canonicalKey = `${THOUGHT_METADATA_FOLDER}/${id}.json`;
  const canonical = JSON.parse(f.metadata.get(canonicalKey)!);
  const shadowId = crypto.randomUUID();
  const shadowKey = `${THOUGHT_METADATA_FOLDER}/${shadowId}.json`;
  const shadow = { ...canonical, thoughtId: shadowId, projectId: null, projectName: "" };
  f.metadata.set(shadowKey, JSON.stringify(shadow, null, 2));
  const untouched = f.metadata.get(shadowKey);
  await f.workspace.shutdown();

  const fresh = f.recreate();
  await fresh.initialize();
  assert.equal(fresh.library.conflictCount, 1);
  assert.deepEqual(fresh.projectThoughts("project-1").map((r) => r.thoughtId), [id]);
  assert.equal(f.metadata.get(shadowKey), untouched, "conflicting source is not rewritten");
  await assert.rejects(fresh.assignProject(id, null), /元数据重复/);
  assert.equal(f.metadata.get(canonicalKey), JSON.stringify(canonical, null, 2));
  await fresh.shutdown();
});

test("daily closeout stores a human-readable immutable snapshot with a link; later edits change only the canonical thought", async () => {
  const f = thoughtFixture();
  const date = "2026-10-16";
  const id = await f.workspace.create(date, "角动量与旋转");
  await f.workspace.open(id);
  f.workspace.edit(id, "第一版推导");
  await f.workspace.flush();
  const file = f.files.get(f.workspace.pathFor(id))!;
  file.stat.mtime = new Date(`${date}T12:00:00`).getTime();
  const snapshots = await loadThoughtLibrarySnapshots(f.app, date);
  assert.equal(snapshots.length, 1);
  const diary = "# 4 思论\n";
  const result = mergeTemporaryDraftsIntoDiary(diary, snapshots, ["# 1 实录"], ["# 4 思论"]);
  assert.match(result.content, /第一版推导/);
  assert.match(result.content, /打开原思论/);
  assert.doesNotMatch(result.content, /thoughtId:|projectId:|schemaVersion:/);
  const replay = mergeTemporaryDraftsIntoDiary(result.content, snapshots, ["# 1 实录"], ["# 4 思论"]);
  assert.equal(replay.content, result.content);
  f.workspace.edit(id, "第二版推导"); await f.workspace.flush();
  assert.equal((await f.app.vault.read(file)), "第二版推导");
  assert.match(result.content, /第一版推导/);
  assert.doesNotMatch(result.content, /第二版推导/);
  await f.workspace.shutdown();
});
