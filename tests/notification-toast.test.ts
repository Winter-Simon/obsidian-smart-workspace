import test from "node:test";
import assert from "node:assert/strict";
import { buildWindowsToastXml, filePathToUri, FLASHNOTE_TOAST_INPUT_ID, normalizeNotificationAppName, parseWindowsToastActivation, smartWorkspaceLaunchUri, withNotificationContextToken } from "../src/data/notification-toast.ts";

test("浮记通知使用正文印章并提供原生输入、记下和关闭动作", () => {
  const xml = buildWindowsToastXml({
    title: "有奏报来呈奏",
    body: "请记录此刻所行所思。",
    imageUri: "file:///D:/Vault/seal.png",
    action: "flashnote",
    persistent: true
  });

  assert.match(xml, /placement="appLogoOverride"/);
  assert.match(xml, /src="file:\/\/\/D:\/Vault\/seal\.png"/);
  assert.match(xml, new RegExp(`<input id="${FLASHNOTE_TOAST_INPUT_ID}" type="text"\/>`));
  assert.doesNotMatch(xml, /Enter 写入|Shift\+Enter 换行|此刻所行所思…/);
  assert.match(xml, new RegExp(`content="记下" arguments="capture" activationType="foreground" hint-inputId="${FLASHNOTE_TOAST_INPUT_ID}"`));
  assert.match(xml, /content="关闭" arguments="dismiss" activationType="system"/);
  assert.match(xml, /<toast launch="obsidian:\/\/smart-workspace\?target=flashnote" activationType="protocol" scenario="reminder" duration="long">/);
});

test("Toast activation JSON 完整回传中文、空格和 XML 特殊字符", () => {
  const value = " 此刻 & <所思> \"一\" ";
  const payload = JSON.stringify({ kind: "activated", argument: "capture", input: { [FLASHNOTE_TOAST_INPUT_ID]: value } });
  assert.deepEqual(parseWindowsToastActivation(payload), {
    kind: "activated",
    argument: "capture",
    input: { [FLASHNOTE_TOAST_INPUT_ID]: value }
  });
  assert.equal(parseWindowsToastActivation("not-json"), null);
});

test("普通通知不包含浮记专用动作", () => {
  const xml = buildWindowsToastXml({ title: "提醒", body: "待办已到时。", action: "homepage" });
  assert.doesNotMatch(xml, /<actions>/);
  assert.doesNotMatch(xml, /scenario="reminder"|duration="long"/);
  assert.match(xml, /target=homepage/);
});

test("空正文 Toast 不生成空的正文节点", () => {
  const xml = buildWindowsToastXml({ title: "有奏报来呈奏", body: "", action: "flashnote" });
  assert.doesNotMatch(xml, /<text><\/text>/);
});

test("Toast 文本、图片和协议参数进行 XML 转义", () => {
  const xml = buildWindowsToastXml({
    title: "A&B <C>",
    body: "\"正文\" '一'",
    imageUri: "file:///D:/A&B.png",
    launchUri: "obsidian://smart-workspace?target=flashnote&source=a\"b",
    action: "flashnote"
  });

  assert.match(xml, /A&amp;B &lt;C&gt;/);
  assert.match(xml, /&quot;正文&quot; &apos;一&apos;/);
  assert.match(xml, /A&amp;B\.png/);
  assert.match(xml, /target=flashnote&amp;source=a&quot;b/);
});

test("Windows 图片路径转换为可用于 Toast 的 file URI", () => {
  assert.equal(filePathToUri("D:\\Vault\\图片 文件#1.png"), "file:///D:/Vault/%E5%9B%BE%E7%89%87%20%E6%96%87%E4%BB%B6%231.png");
  assert.equal(filePathToUri(""), "");
  assert.equal(
    smartWorkspaceLaunchUri("flashnote", "示例库 Vault"),
    "obsidian://smart-workspace?vault=%E7%A4%BA%E4%BE%8B%E5%BA%93+Vault&target=flashnote"
  );
  assert.equal(
    smartWorkspaceLaunchUri("flashnote", "示例库 Vault", "ctx 1"),
    "obsidian://smart-workspace?vault=%E7%A4%BA%E4%BE%8B%E5%BA%93+Vault&target=flashnote&context=ctx+1"
  );
  assert.equal(withNotificationContextToken("obsidian://smart-workspace?target=flashnote", "ctx/1"), "obsidian://smart-workspace?target=flashnote&context=ctx%2F1");
});

test("Windows Toast bridge remains isolated while flashnote production routes use WPF capture", async () => {
  const { readFile } = await import("node:fs/promises");
  const [notifications, main, reminders] = await Promise.all([
    readFile(new URL("../src/actions/notifications.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/main.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/actions/reminders.ts", import.meta.url), "utf8")
  ]);
  assert.match(notifications, /notificationContextBridge\.capture\(context\)/);
  assert.match(notifications, /withNotificationContextToken\(identity\.launchUri/);
  assert.match(notifications, /sendWindowsToast\(title, body, effectiveIdentity/);
  assert.match(main, /consumeNotificationContext\(contextToken\)/);
  assert.match(main, /this\.openFlashnoteModal\(context\)/);
  assert.match(main, /action === "flashnote"[\s\S]*showFlashnoteCaptureWindow\("reminder", body/);
  assert.match(reminders, /Math\.max\(1, settings\.flashnoteReminderMinutes\) \* 60_000/);
  assert.match(reminders, /plugin\.notify\("", body, "flashnote"\)/);
  assert.doesNotMatch(main, /captureFlashnoteFromNotification|commitInlineFlashnote/);
  assert.doesNotMatch(notifications, /saveData|data\.json|vault\.process/);
  assert.match(notifications, /childProcess\.spawn/);
  assert.match(notifications, /parseWindowsToastActivation/);
  assert.match(notifications, /onInlineCapture/);
  assert.match(notifications, /\.add_Activated\(\$activatedHandler\)/);
  assert.match(notifications, /\.remove_Activated\(\$activatedToken\)/);
  assert.match(notifications, /\$signal\.Wait\(\)\|Out-Null/);
  assert.match(notifications, /flashnote toast request→ready/);
  assert.match(notifications, /eventArgs\.Reason/);
  assert.match(notifications, /reason -ne 'TimedOut'/);
  assert.doesNotMatch(notifications, /SMART_TOAST_TTL_SECONDS/);
  assert.doesNotMatch(notifications, /Register-ObjectEvent/);
});

test("manual command and reminder timer converge on one persistent WPF capture window", async () => {
  const { readFile } = await import("node:fs/promises");
  const main = await readFile(new URL("../src/main.ts", import.meta.url), "utf8");
  const command = main.slice(main.indexOf('id: "new-flashnote"'), main.indexOf('id: "new-today-todo"'));
  const entry = main.slice(main.indexOf("async openFocusedFlashnoteCapture"), main.indexOf("globalFlashnoteShortcutStatus"));
  const reminderWindow = entry.slice(entry.indexOf("async showFlashnoteCaptureWindow"), entry.indexOf("private async handleFlashnoteCaptureUnavailable"));
  const writer = main.slice(main.indexOf("async addFlashnote"), main.indexOf("async addTodo"));
  const todoWriter = main.slice(main.indexOf("async addTodo"), main.indexOf("async addFinanceTransaction"));

  assert.match(command, /name: "新建浮记"/);
  assert.match(command, /callback: \(\) => void this\.openFocusedFlashnoteCapture\("", createFlashnotePendingToken\(\), "command"\)/);
  assert.doesNotMatch(command, /openFlashnoteModal|maybeFlashnoteReminder/);
  assert.match(entry, /showFlashnoteCaptureWindow\("manual", "", pendingToken, source/);
  assert.match(entry, /this\.flashnoteCaptureWindow\.show\(/);
  assert.match(entry, /title: this\.settings\.flashnoteCaptureTitle/);
  assert.match(entry, /hint: this\.settings\.flashnoteCaptureHint/);
  assert.match(reminderWindow, /mode === "reminder"[\s\S]*captureWindowContext\(\)[\s\S]*bringObsidianToFront\(\)[\s\S]*openFlashnoteModal\(notificationContext/);
  assert.doesNotMatch(reminderWindow, /sendSmartNotification/);
  assert.doesNotMatch(entry, /maybeFlashnoteReminder|lastFlashnoteAt/);
  assert.match(main, /FlashnoteCaptureWindowController/);
  assert.doesNotMatch(writer, /isPathClosed/);
  assert.match(todoWriter, /isPathClosed\(this\.diaryPath\(\)\)/, "Todo 收卷锁必须保持");
  assert.match(writer, /flashnotePendingStore\.persist[\s\S]*await appendFlashnote\([\s\S]*this\.reminderState\.lastFlashnoteAt = Date\.now\(\)[\s\S]*saveReminderState\(\)[\s\S]*flashnotePendingStore\.remove/);
  assert.match(main, /async notify[\s\S]*action === "flashnote"[\s\S]*showFlashnoteCaptureWindow\("reminder", body/);
  assert.match(main, /commitFlashnoteCaptureWindow[\s\S]*this\.addFlashnote\(value, \{ pendingToken: event\.token, source: event\.source \}\)/);
  assert.match(main, /flashnoteCaptureWindow\.showSuccess/);
  assert.match(main, /⚠ 浮记未写入，原文已保留/);
});

test("通知名称允许自定义并对空值和控制字符回退", () => {
  assert.equal(normalizeNotificationAppName("  奏报中心  "), "奏报中心");
  assert.equal(normalizeNotificationAppName("\n\t"), "Obsidian");
  assert.equal(normalizeNotificationAppName("Obsi\u0000dian"), "Obsidian");
});
