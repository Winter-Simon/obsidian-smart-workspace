import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { DEFAULT_SETTINGS, SETTINGS_SCHEMA_VERSION, migrateSettingsData } from "../src/settings/model.ts";
import { SETTINGS_CATEGORIES, SETTING_PLACEMENTS, matchesSettingsSearch, settingsTabKeys } from "../src/settings/presentation.ts";

test("全部持久化 setting key 都有唯一的新分类与呈现责任", () => {
  const keys = Object.keys(DEFAULT_SETTINGS).sort();
  assert.deepEqual(Object.keys(SETTING_PLACEMENTS).sort(), keys);
  assert.equal(new Set(Object.keys(SETTING_PLACEMENTS)).size, keys.length);
  assert.deepEqual(SETTINGS_CATEGORIES.map((item) => item.label), ["常用", "外观", "工作流", "Focus", "系统"]);
  assert.ok(settingsTabKeys().length > 0);
  for (const key of keys as (keyof typeof SETTING_PLACEMENTS)[]) {
    const placement = SETTING_PLACEMENTS[key];
    assert.ok(SETTINGS_CATEGORIES.some((category) => category.id === placement.category), `${key} category`);
    assert.ok(placement.section, `${key} section`);
    if (placement.exposure !== "setting-tab") assert.ok(placement.note, `${key} managed note`);
  }
  assert.deepEqual(SETTING_PLACEMENTS.openOnStartup, { legacyCategory: "home", category: "common", section: "opening", exposure: "setting-tab" });
  assert.equal(SETTING_PLACEMENTS.calendarDefaultView.category, "workflow");
  assert.equal(SETTING_PLACEMENTS.diaryFolder.category, "system");
  assert.equal(SETTING_PLACEMENTS.flashnoteReminderEnabled.category, "system");
  assert.equal(SETTING_PLACEMENTS.focusFontCjk.category, "focus");
  assert.equal(SETTING_PLACEMENTS.globalFlashnoteShortcut.category, "common");
  assert.equal(SETTING_PLACEMENTS.globalFocusShortcut.category, "common");
  assert.equal(SETTING_PLACEMENTS.globalFocusShortcut.section, "global-focus-shortcut");
  assert.equal(SETTING_PLACEMENTS.mailProvider.category, "system");
  assert.equal(SETTING_PLACEMENTS.decisionFolder.category, "system");
  assert.equal(SETTING_PLACEMENTS.feedbackEnabled.category, "workflow");
  assert.equal(SETTING_PLACEMENTS.flashnoteCaptureTitle.section, "flashnote-capture-window");
  assert.equal(SETTING_PLACEMENTS.flashnoteCaptureHint.section, "flashnote-capture-window");
  assert.equal(SETTING_PLACEMENTS.schemaVersion.exposure, "automatic");
  assert.equal(SETTING_PLACEMENTS.calendarSplitRatio.exposure, "workspace-control");
  assert.equal(SETTING_PLACEMENTS.calendarShowRoutinePreview.exposure, "legacy");
  assert.equal(SETTING_PLACEMENTS.dailyTodoTemplate.exposure, "legacy");
  assert.equal(SETTING_PLACEMENTS.defaultExpandedProjectTypes.exposure, "legacy");
  assert.equal(settingsTabKeys().includes("defaultExpandedProjectTypes"), false);
});

function runtimeSourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return runtimeSourceFiles(path);
    return entry.isFile() && entry.name.endsWith(".ts") ? [path] : [];
  });
}

test("设置页不会暴露完全没有运行时消费者的僵尸 key", () => {
  const sourceRoot = fileURLToPath(new URL("../src/", import.meta.url));
  const runtime = runtimeSourceFiles(sourceRoot)
    .filter((path) => !/[\\/]settings[\\/]/.test(path) && !/[\\/]generated[\\/]user-guide\.ts$/.test(path))
    .map((path) => readFileSync(path, "utf8"))
    .join("\n");
  const zombies = settingsTabKeys().filter((key) => !new RegExp(`\\b${String(key)}\\b`).test(runtime));
  assert.deepEqual(zombies, []);
});

test("每个可见设置 section 只属于一个分类，审议分栏不会再中断后续分类渲染", () => {
  const sectionOwners = new Map<string, Set<string>>();
  for (const placement of Object.values(SETTING_PLACEMENTS)) {
    if (placement.exposure !== "setting-tab") continue;
    const owners = sectionOwners.get(placement.section) ?? new Set<string>();
    owners.add(placement.category);
    sectionOwners.set(placement.section, owners);
  }
  const mixed = [...sectionOwners.entries()].filter(([, owners]) => owners.size !== 1);
  assert.deepEqual(mixed, []);
  assert.equal(SETTING_PLACEMENTS.reviewSplit.category, "workflow");
  assert.equal(SETTING_PLACEMENTS.reviewSplit.section, "review-layout");

  const source = readFileSync(new URL("../src/settings/tab.ts", import.meta.url), "utf8");
  const dispatch = source.slice(source.indexOf('this.section(parent, "dispatch-layout"'), source.indexOf('this.section(parent, "calendar"'));
  const notifications = source.slice(source.indexOf("private renderNotifications"), source.indexOf("private revokeQuickCapturePreviewUrl"));
  assert.doesNotMatch(dispatch, /"reviewSplit"/);
  assert.match(notifications, /this\.section\(parent, "review-layout"[\s\S]*"reviewSplit"/);
  assert.match(source, /\["behavior", "dispatch-layout"[\s\S]*"review-layout"[\s\S]*\]\.includes\(section\)\) return "workflow"/);
  assert.doesNotMatch(source, /默认展开项目类型/);
});

test("所有设置页责任 key 都恰好由一个真实 renderer 入口创建", () => {
  const sourceText = readFileSync(new URL("../src/settings/tab.ts", import.meta.url), "utf8");
  const source = ts.createSourceFile("tab.ts", sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const keyArgument = new Map<string, number>([
    ["createSetting", 3], ["addText", 3], ["addLiveText", 3], ["addToggle", 3], ["addDropdown", 3], ["addFocusFontSetting", 3],
    ["addOpenMode", 3], ["addNumber", 3], ["addTime", 3], ["addPath", 3], ["addTagList", 2], ["addPhraseEditor", 3]
  ]);
  const counts = new Map<string, number>();
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      const index = keyArgument.get(method);
      const argument = index === undefined ? undefined : node.arguments[index];
      if (argument && ts.isStringLiteral(argument) && argument.text in SETTING_PLACEMENTS) {
        counts.set(argument.text, (counts.get(argument.text) ?? 0) + 1);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  assert.deepEqual([...counts.keys()].sort(), settingsTabKeys().map(String).sort());
  assert.deepEqual([...counts.entries()].filter(([, count]) => count !== 1), []);
});

test("设置搜索从真实渲染行建立索引并保留路径与返回上下文", () => {
  const source = readFileSync(new URL("../src/settings/tab.ts", import.meta.url), "utf8");
  assert.match(source, /querySelectorAll<HTMLElement>\("\.setting-item\[data-setting-key\]"\)/);
  assert.match(source, /\.setting-item-name/);
  assert.match(source, /\.setting-item-description/);
  assert.match(source, /path:\s*`\$\{settingsCategory\(category\)\.label\} \/ \$\{settingsSubpageLabel\(category, subpage\)\} \/ \$\{section\?\.dataset\.settingsSectionLabel/);
  assert.match(source, /this\.searchReturnContext \?\?=/);
  assert.match(source, /restoreSearchContext\(\)/);
  assert.match(source, /locateSearchEntry/);
  assert.match(source, /scrollIntoView/);
  assert.match(source, /verifySettingsCoverage/);
  assert.doesNotMatch(source, /SEARCH_(?:INDEX|METADATA|LABELS)/);
  const entry = { name: "日记目录", description: "浮记、待办和统计记录的数据来源。", path: "系统 / 数据 / 今日文件" };
  assert.equal(matchesSettingsSearch(entry, "日记"), true);
  assert.equal(matchesSettingsSearch(entry, "统计记录"), true);
  assert.equal(matchesSettingsSearch(entry, "系统"), true);
  assert.equal(matchesSettingsSearch(entry, "系统通知"), false);
});

test("设置导航、渐进展示、自动保存反馈与维护确认具备稳定契约", () => {
  const source = readFileSync(new URL("../src/settings/tab.ts", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(source, /createEl\("nav", \{ cls: "smart-homepage-settings-navigation", attr: \{ "aria-label": "设置分类" \} \}\)/);
  assert.match(source, /button\.setAttr\("aria-current", "page"\)/);
  assert.match(source, /private buildSubpageNavigation/);
  assert.match(source, /private selectSettingsSubpage/);
  assert.match(source, /sws-settings-subnav/);
  assert.match(source, /COLLAPSED_SETTINGS_SECTIONS/);
  assert.match(source, /sws-settings-section-details/);
  assert.match(source, /type: "search"[\s\S]*"aria-label": "搜索设置"/);
  assert.match(source, /role: "status", "aria-live": "polite"/);
  assert.match(source, /private dependentGroup/);
  assert.match(source, /group\.hidden = !expanded/);
  assert.match(source, /CustomEvent<boolean>\("sws-setting-change"/);
  assert.match(source, /private async persistSettings/);
  assert.match(source, /updateSaveStatus\("保存失败，请重试", "is-error"\)/);
  assert.match(source, /设置保存失败/);
  assert.match(source, /new ConfirmActionModal\([\s\S]*恢复全部默认设置？/);
  assert.match(source, /new ConfirmActionModal\([\s\S]*导入这份设置？/);
  assert.match(source, /设置导入失败/);
  assert.match(source, /无法读取设置文件/);
  const toggleHelper = source.slice(source.indexOf("private addToggle"), source.indexOf("private addDropdown"));
  assert.doesNotMatch(toggleHelper, /this\.display\(\)/);
  assert.match(styles, /smart-homepage-settings-layout[^}]*grid-template-columns:\s*var\(--smart-settings-nav-width\)\s+minmax\(0,\s*1fr\)/s);
  assert.match(styles, /\.sws-settings-subnav/);
  assert.match(styles, /\.sws-settings-section-details/);
  assert.match(styles, /@container\s*\(max-width:\s*580px\)[\s\S]*smart-homepage-settings-navigation[^}]*display:\s*none/s);
  assert.match(styles, /@container\s*\(max-width:\s*580px\)[\s\S]*smart-homepage-settings-compact-nav[^}]*display:\s*flex/s);
  assert.doesNotMatch(styles, /smart-homepage-settings-tabs/);
});

test("0.20.8 设置控件对非法值和动态空数据都有可见回退，Focus 字体提供预设与自定义", () => {
  const source = readFileSync(new URL("../src/settings/tab.ts", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(source, /暂无可用选项/);
  assert.match(source, /Object\.prototype\.hasOwnProperty\.call\(options, current\)/);
  assert.match(source, /暂无启用习惯/);
  assert.match(source, /无法读取习惯登记/);
  assert.match(source, /private addFocusFontSetting/);
  assert.match(source, /自定义字体族…/);
  assert.match(source, /霞鹜文楷 \/ LXGW WenKai/);
  assert.match(source, /JetBrains Mono \/ Consolas/);
  assert.match(styles, /\.sws-focus-font-setting \.setting-item-control/);
  assert.match(source, /settingsAdvancedGroup/);
  assert.match(source, /今日主线高级取景/);
  assert.doesNotMatch(source, /本周主线高级取景/);
  assert.match(source, /显示细节/);
  assert.match(source, /浮窗细节/);
  assert.match(source, /轮次与自动行为/);
  assert.match(source, /details\.sws-settings-advanced-group/);
  assert.match(styles, /\.sws-settings-advanced-group/);
});

test("旧 data.json 键保持原值且无需为信息架构重排迁移 schema", () => {
  const raw = {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    openOnStartup: false,
    diaryFolder: "旧日记目录",
    flashnoteReminderEnabled: false,
    homepageFontSize: 22,
    guardRequireRecord: false
  };
  const migrated = migrateSettingsData(raw);
  assert.equal(migrated.schemaVersion, SETTINGS_SCHEMA_VERSION);
  assert.equal(migrated.openOnStartup, false);
  assert.equal(migrated.diaryFolder, "旧日记目录");
  assert.equal(migrated.flashnoteReminderEnabled, false);
  assert.equal(migrated.homepageFontSize, 22);
  assert.equal(migrated.guardRequireRecord, false);
});

test("浮记小窗标题与提示独立于 reminder dependent group", () => {
  const source = readFileSync(new URL("../src/settings/tab.ts", import.meta.url), "utf8");
  const captureStart = source.indexOf('this.section(parent, "flashnote-capture-window"');
  const reminderStart = source.indexOf('this.section(parent, "flashnote-reminders"');
  const shortcutStart = source.indexOf('this.section(parent, "global-flashnote-shortcut"');
  const capture = source.slice(captureStart, reminderStart);
  const reminder = source.slice(reminderStart, shortcutStart);
  assert.ok(captureStart >= 0 && reminderStart > captureStart);
  assert.match(capture, /"flashnoteCaptureTitle"/);
  assert.match(capture, /"flashnoteCaptureHint"/);
  assert.doesNotMatch(capture, /dependentGroup/);
  assert.doesNotMatch(reminder, /flashnoteCaptureTitle|flashnoteCaptureHint/);
  assert.doesNotMatch(source, /Windows 浮记 Toast/);
  assert.match(source, /在其他程序前台时直接唤出浮记小窗。/);
});

test("兼容字段只显示摘要，不把内部 key 当成人类设置逐项罗列", () => {
  const source = readFileSync(new URL("../src/settings/tab.ts", import.meta.url), "utf8");
  const advanced = source.slice(source.indexOf("private renderAdvanced"), source.indexOf("private addTodayProgressWeights"));
  assert.match(advanced, /兼容层正常/);
  assert.match(advanced, /历史兼容/);
  assert.doesNotMatch(advanced, /item\.createEl\("code"/);
});

test("弹窗不透明度由外观设置唯一呈现且默认完全不透明", () => {
  const source = readFileSync(new URL("../src/settings/tab.ts", import.meta.url), "utf8");
  assert.equal(DEFAULT_SETTINGS.modalOpacity, 100);
  assert.deepEqual(SETTING_PLACEMENTS.modalOpacity, { legacyCategory: "appearance", category: "appearance", section: "popup-style", exposure: "setting-tab" });
  assert.match(source, /"弹窗不透明度"[\s\S]*"modalOpacity",\s*60,\s*100,\s*5/);
});
