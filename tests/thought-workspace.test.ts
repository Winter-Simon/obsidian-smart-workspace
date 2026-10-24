import test from "node:test";
import assert from "node:assert/strict";
import { thoughtFixture } from "./thought-fixture.ts";
import { archiveTemporaryDrafts, loadTemporaryDrafts, TEMP_DRAFT_ARCHIVE_FOLDER } from "../src/data/temporary-drafts.ts";
import { ThoughtRegistry, parseThoughtRegistry, type ThoughtRecovery } from "../src/thoughts/registry.ts";
import { ThoughtWorkspace } from "../src/thoughts/workspace.ts";

const date = "2026-10-08";
test("canonical Markdown owns content; stable IDs, independent metadata and multiple residents survive reload", async () => {
  const f = thoughtFixture();
  f.add(`知行纪实本末/临时稿/2026-10-07 思论-既有.md`, "原文");
  await f.workspace.initialize();
  const existing = f.workspace.list()[0];
  const ids = await Promise.all(["甲", "乙", "丙"].map((title) => f.workspace.create(date, title)));
  assert.equal(new Set(ids).size, 3);
  assert.equal(await f.workspace.create(date, "甲"), ids[0]);
  for (const id of ids) await f.workspace.open(id);
  await f.workspace.setResident(ids[0], true); await f.workspace.setResident(ids[1], true);
  await f.workspace.setAlwaysOnTop(ids[0], true);
  await f.workspace.setBounds(ids[0], { x: 12, y: 30, width: 610, height: 460 }, { id: "2", scaleFactor: 1.5, workArea: { x: 0, y: 0, width: 1200, height: 900 } });
  f.workspace.edit(ids[0], "同一份 Markdown\n正文"); await f.workspace.flush();
  assert.equal(await f.app.vault.read(f.files.get(f.workspace.pathFor(ids[0]))!), "同一份 Markdown\n正文");
  assert.doesNotMatch(JSON.stringify(f.registry.records), /同一份 Markdown/);
  assert.doesNotMatch(await f.app.vault.read(f.files.get(f.workspace.pathFor(ids[0]))!), /thoughtId|resident/);
  await f.workspace.shutdown();
  const next = f.recreate(); await next.initialize();
  assert.deepEqual(new Set(next.list().filter((r) => r.resident).map(r => r.thoughtId)), new Set([ids[0], ids[1]]));
  await next.setResident(ids[0], false);
  assert.equal(next.list().find(r => r.thoughtId === ids[1])!.resident, true);
  assert.equal(next.list().find((r) => r.thoughtId === ids[0])!.bounds!.width, 610);
  assert.equal(next.list().find((r) => r.thoughtId === ids[0])!.alwaysOnTop, true);
  assert.equal(next.list().find((r) => r.title === "既有")!.thoughtId, existing.thoughtId);
  await next.shutdown();
});

test("autosave debounces to one canonical write and title creation never stores title as body", async () => {
  const f = thoughtFixture(40), id = await f.workspace.create(date, "极简标题"); await f.workspace.open(id);
  assert.equal(await f.app.vault.read(f.files.get(f.workspace.pathFor(id))!), "");
  f.workspace.edit(id, "第一字"); f.workspace.edit(id, "第二字"); f.workspace.edit(id, "最终文本");
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(f.processCount, 1);
  assert.equal(f.workspace.projection(id).status, "saved");
  assert.equal(await f.app.vault.read(f.files.get(f.workspace.pathFor(id))!), "最终文本");
  await f.workspace.shutdown();
});

test("save failure retains exact draft, retry saves it, and recovery survives reload without making a second content owner", async () => {
  const f = thoughtFixture(), id = await f.workspace.create(date, "失败恢复"); await f.workspace.open(id);
  f.failSave = true; f.workspace.edit(id, "一行\n中文草稿💡");
  assert.equal(await f.workspace.save(id), false);
  assert.equal(f.workspace.projection(id).content, "一行\n中文草稿💡");
  assert.equal(f.workspace.projection(id).status, "error");
  assert.equal(await f.app.vault.read(f.files.get(f.workspace.pathFor(id))!), "");
  await f.workspace.shutdown();
  const next = f.recreate(); await next.initialize(); await next.open(id);
  assert.equal(next.projection(id).content, "一行\n中文草稿💡");
  f.failSave = false; await next.flush([id]);
  assert.equal(await f.app.vault.read(f.files.get(next.pathFor(id))!), "一行\n中文草稿💡");
  assert.equal(await next.registry.recovery(id), null);
  await next.shutdown();
});

test("external edit is protected by Vault.process compare-and-swap even before modify notification; retain never authorizes overwrite", async () => {
  const f = thoughtFixture(), id = await f.workspace.create(date, "冲突"); await f.workspace.open(id);
  const file = f.files.get(f.workspace.pathFor(id))!;
  f.workspace.edit(id, "桌面缓冲"); f.content.set(file, "Obsidian 新正文");
  assert.equal(await f.workspace.save(id), false);
  assert.equal(f.workspace.projection(id).status, "conflict");
  assert.equal(f.content.get(file), "Obsidian 新正文");
  await f.workspace.retain(id); assert.equal(await f.workspace.save(id), false);
  assert.equal(f.workspace.projection(id).content, "桌面缓冲");
  await f.workspace.shutdown();
  const next = f.recreate(); await next.initialize(); await next.open(id);
  assert.equal(next.projection(id).status, "conflict");
  assert.equal(await next.save(id), false);
  await next.reload(id); assert.equal(next.projection(id).content, "Obsidian 新正文");
  next.edit(id, "基于新正文的修改"); await next.flush([id]); assert.equal(f.content.get(file), "基于新正文的修改");
  await next.shutdown();
});

test("external modification while a clean renderer is catching up cannot be overwritten by a late IPC edit", async () => {
  const f = thoughtFixture(), id = await f.workspace.create(date, "IPC 竞争"); await f.workspace.open(id);
  const file = f.files.get(f.workspace.pathFor(id))!;
  f.content.set(file, "外部新文"); await f.workspace.externalModify(file);
  assert.equal(f.workspace.projection(id).replacement, 1);
  f.workspace.edit(id, "基于旧文的晚到输入", 0);
  assert.equal(await f.workspace.save(id), false);
  assert.equal(f.content.get(file), "外部新文");
  await f.workspace.shutdown();
});

test("edits arriving during an in-flight save are not acknowledged as saved or lost", async () => {
  const f = thoughtFixture(), id = await f.workspace.create(date, "并发输入"); await f.workspace.open(id);
  let release!: () => void; f.beforeProcess = () => new Promise<void>((resolve) => { release = resolve; });
  f.workspace.edit(id, "提交中"); const save = f.workspace.save(id);
  await Promise.resolve(); f.workspace.edit(id, "提交中继续输入"); release(); await save;
  assert.equal(f.workspace.projection(id).status, "dirty");
  assert.equal(f.workspace.projection(id).content, "提交中继续输入");
  f.beforeProcess = undefined; await f.workspace.flush();
  assert.equal(f.content.get(f.files.get(f.workspace.pathFor(id))!), "提交中继续输入");
  await f.workspace.shutdown();
});

test("daily close does not move canonical thoughts; rename preserves their ID and current content", async () => {
  const f = thoughtFixture(), id = await f.workspace.create(date, "旧题"); await f.workspace.open(id);
  const oldPath = f.workspace.pathFor(id); f.workspace.edit(id, "收卷前正文"); await f.workspace.flush();
  assert.match(oldPath, /思论库\//);
  assert.equal((await loadTemporaryDrafts(f.app, date)).length, 0);
  f.workspace.edit(id, "收卷后继续写"); await f.workspace.flush();
  assert.equal(f.files.has(oldPath), true);
  assert.equal(f.workspace.projection(id).record.thoughtId, id);
  assert.equal(f.content.get(f.files.get(f.workspace.pathFor(id))!), "收卷后继续写");
  await f.workspace.rename(id, "新题"); assert.equal(f.workspace.projection(id).record.title, "新题");
  const parent = "知行纪实本末/思论库", nextParent = "知行纪实本末/思论库/分组";
  const file = f.files.get(f.workspace.pathFor(id))!, prior = file.path;
  f.files.delete(prior); file.path = file.path.replace(parent, nextParent); f.files.set(file.path, file);
  await f.workspace.followRename(parent, nextParent);
  f.workspace.edit(id, "搬迁后正文"); await f.workspace.flush();
  assert.equal(f.workspace.pathFor(id), file.path);
  assert.equal(f.content.get(file), "搬迁后正文");
  await f.workspace.shutdown(); const next = f.recreate(); await next.initialize(); assert.equal(next.list()[0].thoughtId, id); await next.shutdown();
});

test("deleted canonical file is never recreated by a stale window and a new file at the old path gets a new identity", async () => {
  const f = thoughtFixture(), id = await f.workspace.create(date, "删除"); await f.workspace.open(id);
  const path = f.workspace.pathFor(id); f.workspace.edit(id, "保留文本"); f.files.delete(path); await f.workspace.deleted(path);
  assert.equal(await f.workspace.save(id), false); assert.equal(f.files.has(path), false);
  f.add(path, "新实体"); await f.workspace.discover();
  assert.notEqual(f.workspace.list()[0].thoughtId, id);
  assert.equal(f.workspace.projection(id).content, "保留文本");
  await f.workspace.shutdown();
});

test("explicit thought deletion uses Obsidian trash and hides the removed thought from the launcher", async () => {
  const f = thoughtFixture();
  const id = await f.workspace.create(date, "准备删除"), other = await f.workspace.create(date, "保留");
  await f.workspace.open(id);
  const path = f.workspace.pathFor(id);
  f.workspace.edit(id, "删除前最后的正文");
  await f.workspace.trash(id);
  assert.equal(f.files.has(path), false);
  assert.equal(f.workspace.projection(id).record.missing, true);
  assert.deepEqual(f.workspace.list().map((r) => r.thoughtId), [other]);
  assert.equal(await f.registry.recovery(id), null);
  await f.workspace.shutdown();
});

test("thought trash failure preserves the editor and canonical file for retry", async () => {
  const f = thoughtFixture();
  const id = await f.workspace.create(date, "删除失败");
  await f.workspace.open(id);
  const path = f.workspace.pathFor(id);
  f.workspace.edit(id, "未保存的正文");
  f.failTrash = true;
  await assert.rejects(f.workspace.trash(id), /trash unavailable/);
  assert.equal(f.workspace.projection(id).record.missing, false);
  assert.equal(f.content.get(f.files.get(path)!), "未保存的正文");
  f.failTrash = false;
  await f.workspace.trash(id);
  assert.equal(f.files.has(path), false);
  await f.workspace.shutdown();
});

test("registry corruption does not silently reset or overwrite machine state; atomic failures keep last good registry", async () => {
  const f = thoughtFixture(); f.metadata.set(f.registry.path, "{broken");
  await assert.rejects(f.workspace.initialize()); assert.equal(f.metadata.get(f.registry.path), "{broken");
  await f.workspace.shutdown(); assert.equal(f.metadata.get(f.registry.path), "{broken", "shutdown after failed load must not overwrite the original");
  assert.throws(() => parseThoughtRegistry(JSON.stringify({ schemaVersion: 1, records: [{ thoughtId: "valid-id", path: "../escape.md", title: "bad" }] })));
  const good = thoughtFixture(); await good.workspace.initialize(); const old = good.metadata.get(good.registry.path);
  good.failMetadata = true; await assert.rejects(good.workspace.create(date, "创建尚未完成"));
  assert.equal(good.metadata.get(good.registry.path), old);
  good.failMetadata = false; await good.workspace.shutdown();
});

test("adapters that refuse replacing a rename target promote metadata with a recoverable backup", async () => {
  const f = thoughtFixture();
  const adapter = f.app.vault.adapter, rename = adapter.rename.bind(adapter);
  adapter.rename = async (from, to) => { if (await adapter.exists(to)) throw new Error("target exists"); await rename(from, to); };
  const id = await f.workspace.create(date, "兼容 adapter"); await f.workspace.open(id);
  await f.workspace.setResident(id, true); await f.workspace.setAlwaysOnTop(id, true);
  const persisted = parseThoughtRegistry(f.metadata.get(f.registry.path)!);
  assert.equal(persisted[0].resident, true); assert.equal(persisted[0].alwaysOnTop, true);
  assert.equal(f.metadata.has(`${f.registry.path}.bak`), false);
  await f.workspace.shutdown();
});

test("a failed promotion preserves the previous registry and can load its backup after interrupted promotion", async () => {
  const f = thoughtFixture(); await f.workspace.initialize();
  // Empty startup no longer writes an unnecessary registry; explicitly
  // persist a baseline to exercise interrupted overwrite recovery.
  assert.equal(f.metadata.has(f.registry.path), false);
  await f.registry.persist();
  const previous = f.metadata.get(f.registry.path)!, adapter = f.app.vault.adapter, rename = adapter.rename.bind(adapter);
  adapter.rename = async (from, to) => {
    if (from.endsWith(".tmp")) throw new Error("promotion failed");
    await rename(from, to);
  };
  await assert.rejects(f.workspace.create(date, "未完成"));
  assert.equal(f.metadata.get(f.registry.path), previous);
  f.metadata.set(`${f.registry.path}.bak`, previous); f.metadata.delete(f.registry.path);
  const registry = new ThoughtRegistry(adapter, "fixture-machine"); await registry.load(); assert.equal(registry.records.length, 0);
});

test("Vault machine writes failing as well as canonical save uses plugin-owned local recovery; recovery waits for explicit retry", async () => {
  const f = thoughtFixture(), local = new Map<string, ThoughtRecovery>();
  const fallback = { read: async (id: string) => local.get(id) ?? null, write: async (draft: ThoughtRecovery) => { local.set(draft.thoughtId, draft); }, remove: async (id: string) => { local.delete(id); } };
  const owner = new ThoughtWorkspace(f.app, new ThoughtRegistry(f.app.vault.adapter, "fallback-machine", fallback));
  const id = await owner.create(date, "双重失败"); await owner.open(id);
  owner.edit(id, "本地备援草稿"); f.failSave = true; f.failMetadata = true;
  assert.equal(await owner.save(id), false); assert.equal(local.get(id)!.content, "本地备援草稿");
  await assert.rejects(owner.shutdown());
  f.failMetadata = false;
  const next = new ThoughtWorkspace(f.app, new ThoughtRegistry(f.app.vault.adapter, "fallback-machine", fallback)); await next.initialize(); await next.open(id);
  assert.equal(next.projection(id).status, "error"); assert.equal(next.projection(id).content, "本地备援草稿");
  f.failSave = false; await next.flush(); assert.equal(local.has(id), false); await next.shutdown();
});

test("shutdown before registry loading completes never writes an empty registry over existing identity", async () => {
  const f = thoughtFixture(), id = await f.workspace.create(date, "启动中"); await f.workspace.setResident(id, true); await f.workspace.shutdown();
  const original = f.metadata.get(f.registry.path), next = f.recreate();
  let release!: () => void;
  const read = f.app.vault.adapter.read.bind(f.app.vault.adapter);
  let delayOnce = true;
  f.app.vault.adapter.read = async (path) => { if (delayOnce) { delayOnce = false; await new Promise<void>((resolve) => { release = resolve; }); } return read(path); };
  const loading = next.initialize(); await new Promise((resolve) => setTimeout(resolve, 0));
  await next.shutdown(); release(); await loading;
  assert.equal(f.metadata.get(f.registry.path), original);
});
