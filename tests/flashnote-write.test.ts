import assert from "node:assert/strict";
import test from "node:test";
import { TFile } from "obsidian";
import { appendFlashnote, countFlashnoteEntryInstances } from "../src/data/diary.ts";
import { cloneDefaultSettings } from "../src/settings/model.ts";

function createRuntime(initial: string, options: { staleVerification?: boolean; rejectWrite?: boolean; concurrentText?: string } = {}) {
  const settings = cloneDefaultSettings();
  const file = Object.assign(new TFile(), { path: `${settings.diaryFolder}/today.md`, basename: "today", extension: "md" });
  let content = initial;
  let reads = 0;
  let processCalls = 0;
  let modifyCalls = 0;
  const app = {
    vault: {
      getAbstractFileByPath: () => file,
      read: async () => {
        reads++;
        if (options.staleVerification && reads > 1) return initial;
        return content;
      },
      process: async (_file: TFile, transform: (value: string) => string) => {
        processCalls++;
        if (options.rejectWrite) throw new Error("write rejected");
        if (options.concurrentText) {
          content = content.replace("# 4 思论", `${options.concurrentText}\n\n# 4 思论`);
        }
        content = transform(content);
      },
      modify: async () => { modifyCalls++; }
    }
  } as any;
  return { app, settings, file, content: () => content, stats: () => ({ reads, processCalls, modifyCalls }) };
}

const CLOSED_DIARY = [
  "---",
  "日终收卷: true",
  "今日战果锁定时间: 23:00",
  "---",
  "# 1 实录",
  "",
  "# 3 浮记",
  "",
  "# 4 思论",
  ""
].join("\n");

test("收卷与战果锁定后，浮记仍通过 latest-content process 追加并写后确认", async () => {
  const runtime = createRuntime(CLOSED_DIARY, { concurrentText: "并发写入仍保留" });
  const result = await appendFlashnote(runtime.app, runtime.settings, "收卷后事实", new Date("2026-09-08T09:13:00"));
  assert.equal(result.beforeCount, 0);
  assert.equal(result.afterCount, 1);
  assert.match(runtime.content(), /09:13 收卷后事实/);
  assert.match(runtime.content(), /并发写入仍保留/);
  assert.deepEqual(runtime.stats(), { reads: 3, processCalls: 1, modifyCalls: 0 });
});

test("同一分钟连续写入相同浮记，每一次都按实例数增量验证", async () => {
  const runtime = createRuntime(CLOSED_DIARY);
  const now = new Date("2026-09-08T09:13:00");
  const first = await appendFlashnote(runtime.app, runtime.settings, "相同内容", now);
  const second = await appendFlashnote(runtime.app, runtime.settings, "相同内容", now);
  assert.deepEqual([first.beforeCount, first.afterCount], [0, 1]);
  assert.deepEqual([second.beforeCount, second.afterCount], [1, 2]);
  assert.equal(countFlashnoteEntryInstances(runtime.content(), runtime.settings.flashnoteHeadings[0], "09:13 相同内容"), 2);
});

test("process reject 与写后读取未确认新增都会显式失败", async () => {
  const rejected = createRuntime(CLOSED_DIARY, { rejectWrite: true });
  await assert.rejects(
    appendFlashnote(rejected.app, rejected.settings, "不能吞掉", new Date("2026-09-08T09:13:00")),
    /write rejected/
  );

  const unverified = createRuntime(CLOSED_DIARY, { staleVerification: true });
  await assert.rejects(
    appendFlashnote(unverified.app, unverified.settings, "不能伪成功", new Date("2026-09-08T09:13:00")),
    /写后校验失败/
  );
});
