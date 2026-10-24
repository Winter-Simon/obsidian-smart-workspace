import assert from "node:assert/strict";
import test from "node:test";
import { FlashnotePendingStore } from "../src/data/flashnote-pending.ts";

test("pending draft remains recoverable until verified success removes its token", async () => {
  const store = new FlashnotePendingStore(null);
  await store.persist("token-1", "原文仍在", "global-shortcut");
  assert.deepEqual((await store.list()).map((item) => [item.token, item.value]), [["token-1", "原文仍在"]]);
  await store.persist("token-1", "原文仍在，可重试", "recovery");
  assert.equal((await store.list())[0].value, "原文仍在，可重试");
  await store.remove("token-1");
  assert.deepEqual(await store.list(), []);
});

test("disk recovery keeps legacy record ownership and editable Todo date/time", async () => {
  const files = new Map<string, string>();
  const runtime = {
    directory: "pending",
    fs: {
      mkdir: async () => {},
      writeFile: async (path: string, value: string) => { files.set(path, value); },
      readFile: async (path: string) => files.get(path) ?? "",
      rename: async (from: string, to: string) => { files.set(to, files.get(from)!); files.delete(from); },
      unlink: async (path: string) => { files.delete(path); },
      readdir: async () => [...files.keys()].map((path) => path.split("\\").at(-1)!)
    }
  };
  const store = new FlashnotePendingStore(runtime);
  await store.persist("legacy-record", "旧实录", "recovery", "record");
  await store.persist("todo-schedule", "整理实验笔记", "global-shortcut", "todo", { date: "2026-10-08", time: "09:" });
  const loaded = await new FlashnotePendingStore(runtime).list();
  assert.equal(loaded.find((item) => item.token === "legacy-record")?.target, "record");
  assert.deepEqual(loaded.find((item) => item.token === "todo-schedule")?.todoReminder, { date: "2026-10-08", time: "09:" });
});

test("concurrent draft edits retain the latest schedule and cannot resurrect pending after success", async () => {
  const files = new Map<string, string>();
  let releaseWrite!: () => void;
  let signalWrite!: () => void;
  const started = new Promise<void>((resolve) => { signalWrite = resolve; });
  const gate = new Promise<void>((resolve) => { releaseWrite = resolve; });
  const runtime = { directory: "pending", fs: {
    mkdir: async () => {},
    writeFile: async (path: string, value: string) => { signalWrite(); await gate; files.set(path, value); },
    readFile: async (path: string) => files.get(path) ?? "",
    rename: async (from: string, to: string) => { files.set(to, files.get(from)!); files.delete(from); },
    unlink: async (path: string) => { files.delete(path); },
    readdir: async () => [...files.keys()].map((path) => path.split("\\").at(-1)!)
  } };
  const store = new FlashnotePendingStore(runtime);
  const old = store.persist("race", "旧标题", "global-shortcut", "todo");
  await started;
  const latest = store.persist("race", "整理实验笔记", "global-shortcut", "todo", { date: "2026-10-08", time: "09:00" });
  releaseWrite();
  await Promise.all([old, latest]);
  assert.equal((await new FlashnotePendingStore(runtime).list())[0].value, "整理实验笔记");
  assert.deepEqual((await new FlashnotePendingStore(runtime).list())[0].todoReminder, { date: "2026-10-08", time: "09:00" });
  const drafting = store.persist("race", "最后一稿", "global-shortcut", "todo", { date: "2026-10-08", time: "09:30" });
  const removing = store.remove("race");
  await Promise.all([drafting, removing]);
  assert.deepEqual(await new FlashnotePendingStore(runtime).list(), []);
});
