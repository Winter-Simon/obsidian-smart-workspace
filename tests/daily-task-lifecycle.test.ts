import test from "node:test";
import assert from "node:assert/strict";
import { parseHabitDefinitions, serializeHabitDefinitions } from "../src/data/habits.ts";
import { removeDailyTaskAndArchiveHabit } from "../src/data/daily-task-lifecycle.ts";

const taskFile = { path: "模板/每日.md", extension: "md" };
const registryFile = { path: "模板/习惯库.md", extension: "md" };
const taskContent = "- [ ] 阅读 <!-- sws-daily-task:TASK-READ -->";
const habit = { taskId: "TASK-READ", currentName: "阅读", createdAt: "2026-08-17", effectiveFrom: "2026-08-17", status: "active" as const, archivedAt: "", historicalNames: [] };

function appFixture(failRegistry: boolean) {
  let template = taskContent;
  let registry = serializeHabitDefinitions([habit]);
  const app = { vault: {
    getAbstractFileByPath: (path: string) => path === taskFile.path ? taskFile : path === registryFile.path ? registryFile : null,
    cachedRead: async (file: any) => file.path === taskFile.path ? template : registry,
    process: async (file: any, transform: (value: string) => string) => {
      if (file.path === taskFile.path) template = transform(template);
      else {
        if (failRegistry) throw new Error("registry write failed");
        registry = transform(registry);
      }
    }
  } } as any;
  return { app, read: () => ({ template, registry }) };
}

test("删除习惯任务成功时同时删除模板并归档 registry", async () => {
  const fixture = appFixture(false);
  const settings = { dailyTaskTemplatePath: taskFile.path } as any;
  const tasks = await removeDailyTaskAndArchiveHabit(fixture.app, settings, habit.taskId, taskContent, true, new Date("2026-08-21T10:00:00"));
  assert.equal(tasks.length, 0);
  assert.equal(fixture.read().template, "");
  assert.equal(parseHabitDefinitions(fixture.read().registry)[0].status, "archived");
});

test("Habit 归档失败时回退模板删除，避免留下跨文件不一致", async () => {
  const fixture = appFixture(true);
  const settings = { dailyTaskTemplatePath: taskFile.path } as any;
  await assert.rejects(removeDailyTaskAndArchiveHabit(fixture.app, settings, habit.taskId, taskContent, true, new Date("2026-08-21T10:00:00")), /registry write failed/);
  assert.equal(fixture.read().template, taskContent);
  assert.equal(parseHabitDefinitions(fixture.read().registry)[0].status, "active");
});
