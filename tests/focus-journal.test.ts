import test from "node:test";
import assert from "node:assert/strict";
import { TFile } from "obsidian";
import { DiaryFocusJournal, renderFocusJournalLine, stripLegacyFocusMarkers } from "../src/focus/journal.ts";
import { DEFAULT_FOCUS_PLAN, type FocusSession } from "../src/focus/types.ts";
import { cloneDefaultSettings } from "../src/settings/model.ts";

function session(id = "one"): FocusSession {
  return { schemaVersion: 1, id, startedAt: new Date("2026-09-16T09:57:00").getTime(), endedAt: null,
    status: "active", subject: "开发番茄钟 🍅", source: { kind: "project", projectNameSnapshot: "Smart WorkSpace" },
    plan: DEFAULT_FOCUS_PLAN, segments: [], effectiveFocusSeconds: 0, breakSeconds: 0, pausedSeconds: 0,
    pauseCount: 0, note: "", journal: { startLogged: false, endLogged: false } };
}
function endedSession(id = "one", seconds = 120): FocusSession {
  const value = session(id);
  value.endedAt = value.startedAt + seconds * 1000;
  value.effectiveFocusSeconds = seconds;
  value.status = "completed";
  return value;
}
function runtime(initial = "# 3 浮记\r\n手写前文\r\n# 4 思论\r\n手写后文\r\n") {
  const settings = cloneDefaultSettings();
  const path = `${settings.diaryFolder}/2026-09-16.md`;
  const file = Object.assign(new TFile(), { path });
  const files = new Map<string, string>([[path, initial]]);
  const folders = new Set<string>();
  let crash = false;
  const app: any = { vault: {
    adapter: { exists: async (p: string) => files.has(p) || folders.has(p), read: async (p: string) => files.get(p),
      mkdir: async (p: string) => { folders.add(p); },
      write: async (p: string, value: string) => { if (crash) { crash = false; throw new Error("simulated crash"); } files.set(p, value); } },
    getAbstractFileByPath: (p: string) => p === path && files.has(p) ? file : null,
    read: async () => files.get(path)!,
    process: async (_file: TFile, transform: (text: string) => string) => { files.set(path, transform(files.get(path)!)); }
  } };
  return { app, settings, files, path, create: () => new DiaryFocusJournal(app, settings),
    content: () => files.get(path)!, crashAfterMarkdown() {
      const process = app.vault.process;
      app.vault.process = async (...args: any[]) => { await process(...args); crash = true; app.vault.process = process; };
    } };
}

test("Focus projection keeps the optional ending note in the final flashnote fact", () => {
  const s = endedSession();
  s.note = "完成定义\n进入证明 <!-- internal -->";
  assert.equal(renderFocusJournalLine(s), "09:57 专注 · 开发番茄钟 🍅 · 2 分钟 · 完成定义 进入证明");
  assert.doesNotMatch(renderFocusJournalLine(s), /专注开始|专注结束|Smart WorkSpace|sws-focus|<!--|internal|one/);
});

test("ending note is written into 浮记 exactly once across journal retries", async () => {
  const r = runtime();
  const s = endedSession("with-note");
  s.note = "想通传播子与 resolvent 的关系";
  await r.create().project(s);
  await r.create().project(s);
  const line = "09:57 专注 · 开发番茄钟 🍅 · 2 分钟 · 想通传播子与 resolvent 的关系";
  assert.equal(r.content().split(line).length - 1, 1);
  assert.match(r.content(), /# 3 浮记[\s\S]*想通传播子与 resolvent 的关系/);
});

test("start writes nothing; ending writes one fact and retries idempotently", async () => {
  const r = runtime(); const active = session(); const original = r.content();
  const activeJournal = await r.create().project(active);
  assert.equal(activeJournal.startLogged, true);
  assert.equal(r.content(), original);
  assert.equal(r.files.has(".smart-workspace/focus/journal/one.json"), false);

  const s = endedSession();
  await r.create().project(s); await r.create().project(s);
  assert.equal(r.content().split("09:57 专注 · 开发番茄钟 🍅 · 2 分钟").length - 1, 1);
  await r.create().project(endedSession("two"));
  assert.equal(r.content().split("09:57 专注 · 开发番茄钟 🍅 · 2 分钟").length - 1, 2);
  assert.doesNotMatch(r.content(), /<!--|sws-focus|专注开始|专注结束/);
  const metadata = JSON.parse(r.files.get(".smart-workspace/focus/journal/one.json")!);
  assert.equal(metadata.start, undefined);
  assert.equal(metadata.end.filePath, r.path);
  assert.equal(metadata.end.renderedLine, renderFocusJournalLine(s));
});

test("0.21.2 active-session start fact is replaced by the 0.21.3 single final fact", async () => {
  const oldLine = "09:57 专注开始 · [Smart WorkSpace] 开发番茄钟 🍅";
  const r = runtime(`# 3 浮记\r\n${oldLine}\r\n# 4 思论\r\n`);
  r.files.set(".smart-workspace/focus/journal/one.json", JSON.stringify({
    schemaVersion: 1,
    start: { filePath: r.path, renderedLine: oldLine, writtenAt: session().startedAt }
  }));
  await r.create().project(endedSession());
  assert.doesNotMatch(r.content(), /专注开始/);
  assert.equal(r.content().split("09:57 专注 · 开发番茄钟 🍅 · 2 分钟").length - 1, 1);
});

test("restart after final Markdown write but before metadata acknowledgement does not duplicate", async () => {
  const r = runtime(); const s = endedSession(); r.crashAfterMarkdown();
  await assert.rejects(r.create().project(s), /simulated crash/);
  await r.create().project(s);
  assert.equal(r.content().split("09:57 专注 · 开发番茄钟 🍅 · 2 分钟").length - 1, 1);
});

test("explicit deletion only removes the exact recorded line and preserves neighboring bytes", async () => {
  const r = runtime(); const original = r.content(); const s = endedSession();
  await r.create().project(s); await r.create().remove(s); await r.create().remove(s);
  assert.equal(r.content(), original);
});

test("edited lines and ambiguous identical facts survive deletion", async () => {
  const r = runtime(); const s = endedSession(); await r.create().project(s);
  r.files.set(r.path, r.content().replace("开发番茄钟 🍅", "我的编辑"));
  const edited = r.content(); await r.create().remove(s); assert.equal(r.content(), edited);
  const duplicate = runtime(); await duplicate.create().project(s); await duplicate.create().project(endedSession("two"));
  const before = duplicate.content(); await duplicate.create().remove(s); assert.equal(duplicate.content(), before);
});

test("legacy repair strips only known comments, keeps all human bytes and backs up before writing", async () => {
  const text = "前文\r\n09:57 开始专注：甲 <!-- sws-focus:one:start -->  \r\n09:58 开始专注：乙 <!-- sws-focus:two:start -->\r\n<!-- user:keep -->\r\n后文";
  const r = runtime(text); await r.create().migrateLegacy([session()]);
  assert.equal(r.content(), stripLegacyFocusMarkers(text));
  const backup = [...r.files].find(([path]) => path.includes("legacy-backups/"));
  assert.equal(JSON.parse(backup![1]).before, text);
  const migrated = r.content(); await r.create().migrateLegacy([session()]); assert.equal(r.content(), migrated);
  await r.create().remove(session());
  assert.match(r.content(), /开始专注：乙/); assert.match(r.content(), /<!-- user:keep -->/);
});

test("cleanup never creates missing notes or deletes legacy text without recorded ownership", async () => {
  const r = runtime("保留 <!-- sws-focus:two:start -->\n");
  await r.create().remove(session()); assert.equal(r.content(), "保留 <!-- sws-focus:two:start -->\n");
  r.files.delete(r.path); await r.create().migrateLegacy([session()]); await r.create().remove(session());
  assert.equal(r.files.has(r.path), false);
});

test("legacy repair cleans reintroduced markers while retaining every prior backup", async () => {
  const original = "手写甲 <!-- sws-focus:one:start -->\r\n";
  const r = runtime(original);
  await r.create().migrateLegacy([session()]);
  const synced = r.content() + "手写乙 <!-- sws-focus:two:end -->\r\n";
  r.files.set(r.path, synced);
  await r.create().migrateLegacy([session()]);
  assert.equal(r.content(), stripLegacyFocusMarkers(synced));
  const backups = [...r.files].filter(([path]) => path.includes("legacy-backups/"));
  assert.equal(backups.length, 2);
  assert.equal(JSON.parse(backups[0][1]).before, original);
  assert.equal(JSON.parse(backups[1][1]).before, synced);
  const clean = r.content();
  await r.create().migrateLegacy([session()]);
  assert.equal(r.content(), clean);
  assert.equal([...r.files.keys()].filter(path => path.includes("legacy-backups/")).length, 2);
});

test("interrupted deletion replays only its recorded transaction", async () => {
  const r = runtime(); const s = endedSession(); await r.create().project(s); r.crashAfterMarkdown();
  await assert.rejects(r.create().remove(s), /simulated crash/);
  await r.create().remove(s);
  assert.doesNotMatch(r.content(), /09:57 专注 · 开发番茄钟/);
  assert.match(r.content(), /手写前文/);
});
