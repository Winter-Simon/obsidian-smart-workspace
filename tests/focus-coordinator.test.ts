import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("FocusCoordinator owns Focus persistence, native window, heartbeat, status and recovery wiring", () => {
  const coordinator = read("src/focus/coordinator.ts");
  assert.match(coordinator, /new FocusStore\(/);
  assert.match(coordinator, /new DiaryFocusJournal\(/);
  assert.match(coordinator, /new FocusController\(/);
  assert.match(coordinator, /new FocusDesktopFloat\(/);
  assert.match(coordinator, /window\.setInterval\(\(\) => void this\.controller\.heartbeat\(\), 1000\)/);
  assert.match(coordinator, /new FocusRecoveryModal\(/);
  assert.match(coordinator, /bringObsidianToFront\(\)/);
  assert.match(coordinator, /recoveryModalOpen/);
  assert.match(coordinator, /private renderStatus\(\)/);
  assert.match(coordinator, /bindFocusScreenPowerEvents\(/);
  assert.match(coordinator, /this\.stopScreenPowerEvents\?\.\(\)/);
  assert.match(coordinator, /this\.controller\.pauseForScreenOff\(\)/);
  assert.match(coordinator, /this\.controller\.resumeAfterScreenOn\(sessionId\)/);
  assert.match(coordinator, /event === "break-target"[\s\S]*notifyBreakComplete\(\)[\s\S]*if \(!visibleAttention\) new Notice/);
});

test("main.ts is the Focus host, not a second lifecycle owner", () => {
  const main = read("src/main.ts");
  const onload = main.slice(main.indexOf("async onload()"), main.indexOf("onunload(): void"));
  assert.match(main, /private focusCoordinator!: FocusCoordinator/);
  assert.match(onload, /new FocusCoordinator\(/);
  assert.doesNotMatch(main, /new FocusStore\(|new DiaryFocusJournal\(|new FocusDesktopFloat\(|new FocusRecoveryModal\(/);
  assert.doesNotMatch(main, /setInterval\(\(\) => void this\.focusController\.heartbeat/);
  assert.match(main, /this\.focusCoordinator\?\.dispose\(\)/);
});

test("Reminder scheduler depends on a narrow host contract instead of importing main.ts", () => {
  const reminders = read("src/actions/reminders.ts");
  assert.doesNotMatch(reminders, /from "\.\.\/main"/);
  assert.match(reminders, /export interface ReminderHost/);
  assert.match(reminders, /registerReminderLoop\(plugin: ReminderHost\)/);
});
