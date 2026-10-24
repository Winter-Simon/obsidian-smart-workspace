import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");

test("确认项目结项后在 Modal submit 返回后的下一事件循环同步成就", () => {
  const start = main.indexOf("confirmProjectCompletion(project");
  const end = main.indexOf("async openDossier(", start);
  const source = main.slice(start, end);
  assert.ok(start >= 0 && end > start);
  const close = source.indexOf("await closeProject(");
  const refresh = source.indexOf("await this.refreshHomepage()", close);
  const deferred = source.indexOf("window.setTimeout", refresh);
  const dispatch = source.indexOf("await this.ensureJourneyDispatch()", deferred);
  const sync = source.indexOf("await this.syncAchievementUnlocks(dispatch)", dispatch);
  assert.ok(close >= 0, "结项动作必须先落 canonical completion");
  assert.ok(refresh > close, "项目页面先刷新到已结项状态");
  assert.ok(deferred > refresh, "成就同步必须 defer 到 Modal submit 返回以后");
  assert.ok(dispatch > deferred && sync > dispatch, "deferred callback 使用 fresh dispatch 同步成就");
});

test("工作区启动会补发 baseline 之后遗漏的未通知成就", () => {
  const start = main.indexOf("private async initializeWorkspace()");
  const end = main.indexOf("private async initializeAchievementBaseline()", start);
  const source = main.slice(start, end);
  const open = source.indexOf("await this.openSmartHomepage(this.settings.startupOpenMode)");
  const reconcile = source.indexOf("await reconcileTodayDailyTasks(this.app, this.settings)");
  assert.ok(open >= 0 && reconcile > open, "启动时必须先打开工作区，再执行可能失败的数据维护");
  assert.match(source, /await this\.initializeAchievementBaseline\(\)/);
  assert.match(source, /achievementInitializedVersion >= 1/);
  assert.match(source, /await this\.ensureJourneyDispatch\(\)/);
  assert.match(source, /await this\.syncAchievementUnlocks\(dispatch\)/);
  assert.match(source, /startup daily reconciliation failed/);
  assert.match(source, /startup feedback baseline failed/);
  assert.match(source, /startup achievement baseline failed/);
  assert.match(source, /startup achievement catch-up failed/);
});

test("startup catch-up 复用 notified event 去重而不是另建通知真相", () => {
  const syncStart = main.indexOf("async syncAchievementUnlocks(");
  const publishStart = main.indexOf("private async publishAchievementUnlocks(", syncStart);
  const publishEnd = main.indexOf("deleteAchievement(", publishStart);
  const source = main.slice(publishStart, publishEnd);
  assert.match(source, /achievementNotifiedEventIds/);
  assert.match(source, /filter\(\(\{ event \}\) => !seen\[event\.id\]\)/);
  assert.doesNotMatch(source, /fresh\.forEach\(\(\{ event \}\) => \{ seen\[event\.id\] = true/);
});

test("notified ID 只在通知真正显示以后才持久化", () => {
  assert.match(main, /new AchievementNotificationCoordinator\([\s\S]*?confirmAchievementNotificationsShown/);
  const start = main.indexOf("private async confirmAchievementNotificationsShown");
  const end = main.indexOf("private enqueueAchievementNotifications", start);
  const source = main.slice(start, end);
  assert.match(source, /seen\[id\] = true/);
  assert.match(source, /await this\.saveSettings\(\)/);
});

test("通知 host 使用当前 Obsidian document 的稳定 body 而不是可重绘 workspace root", () => {
  const start = main.indexOf("private achievementNotificationHost()");
  const end = main.indexOf("private async confirmAchievementNotificationsShown", start);
  const source = main.slice(start, end);
  assert.match(source, /activeRoot\?\.ownerDocument \?\? document/);
  assert.match(source, /return \{ host: documentRef\.body \}/);
});
