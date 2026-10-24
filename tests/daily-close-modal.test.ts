import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const modal = readFileSync(new URL("../src/actions/daily-close-modal.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

test("V12 打开空白写作纸面，已保存正文保持原样，不再强制自动填写", () => {
  assert.match(modal, /this\.modalEl\.addClass\("sws-closeout-v12"\)/);
  assert.match(modal, /this\.record = record;/);
  assert.match(modal, /this\.selectedMaterials = new Set\(\)/);
  assert.match(modal, /this\.renderV12Filters\(\)/);
  assert.match(modal, /this\.renderV12Materials\(\)/);
  assert.match(modal, /this\.recordInput\.focus\(\)/);
  assert.match(modal, /placeholder: "开始记录…"/);
  assert.doesNotMatch(modal, /this\.continueButton|this\.switchStage|120.?160/);
});
test("V12 保留可逆取材、事件书签、分类以及真正的预览保存回调", () => {
  assert.match(modal, /this\.renderV12Filters\(\)/);
  assert.match(modal, /this\.renderV12Materials\(\)/);
  assert.match(modal, /this\.availableMaterials\(\)/);
  assert.match(modal, /this\.selectMaterial\(material\.id, sentence\)/);
  assert.match(modal, /this\.unselectMaterial\(material\.id\)/);
  assert.match(modal, /this\.drafts\.splice\(existing, 1\)/);
  assert.match(modal, /this\.onConfirm\(\{/);
  assert.match(styles, /\/\* V12: approved writing desk/);
  assert.match(styles, /\.sws-closeout-v12-material-scroll/);
  assert.match(styles, /\.sws-closeout-v12-paper-heading/);
});

test("双栏写作页面突出正文，右侧素材和示例并列，窄屏回退单栏", () => {
  assert.match(modal, /writing\.createDiv\("sws-closeout-v3-layout"\)/);
  assert.match(modal, /layout\.createEl\("section", \{ cls: "sws-closeout-v3-manuscript" \}\)/);
  assert.match(modal, /layout\.createEl\("aside", \{ cls: "sws-closeout-v3-rail" \}\)/);
  assert.match(modal, /this\.exampleControls = rail\.createDiv/);
  assert.match(modal, /const toolbar = toolsTop\.createDiv/);
  assert.match(modal, /const other = toolbar\.createDiv/);
  assert.match(styles, /\.sws-closeout-v3-layout\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*minmax\(0, 1\.36fr\) minmax\(0, 1fr\)/s);
  assert.match(styles, /@media \(max-width: 860px\)[\s\S]*?\.sws-closeout-v3-layout \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  assert.match(styles, /\.sws-closeout-v3-rail\s*\{[^}]*border-left: 1px/);
});

test("V5 正反馈只表示真实操作，删除没有明确意义的装饰刻线", () => {
  assert.doesNotMatch(modal, /sws-closeout-v4-mark-dot|sws-closeout-v4-rail-dot|updateWritingFeedback|updateRailFeedback/);
  assert.doesNotMatch(styles, /\.sws-closeout-v4-mark-dot\s*\{/);
  assert.match(modal, /this\.manuscriptPulse\(\)/);
  assert.match(modal, /this\.announce\("已收录关键事件"\)/);
  assert.match(modal, /this\.accessibleFeedback\.setAttribute\("aria-live", "polite"\)/);
});

test("V10 右栏三个固定按钮在默认和展开状态均可见，面板仅在下方滚动", () => {
  assert.match(modal, /toolsTop\.createDiv\("sws-closeout-v2-toolbox sws-closeout-v10-toolbox sws-closeout-mode-switch"\)/);
  assert.match(modal, /this\.sourcesCount = this\.sourceDetails\.createEl\("button"/);
  assert.match(modal, /this\.eventCount = this\.eventDetails\.createEl\("button"/);
  assert.match(modal, /"aria-label": "收卷概览"/);
  assert.match(modal, /sourcePanel = rail\.createDiv\("sws-closeout-v2-tool-body sws-closeout-v10-panel"\)/);
  assert.match(modal, /eventPanel = rail\.createDiv\("sws-closeout-v2-tool-body sws-closeout-v10-panel"\)/);
  assert.match(modal, /sourcePanel\.hidden = true/);
  assert.match(modal, /eventPanel\.hidden = true/);
  assert.match(modal, /statsPanel\.hidden = true/);
  assert.match(modal, /this\.disclosurePanels\.set\(details, panel\)/);
  assert.match(modal, /details\.querySelector<HTMLButtonElement>\("\.sws-closeout-v10-trigger"\)/);
  assert.match(modal, /panel\.hidden = false/);
  assert.match(modal, /if \(panel\) panel\.hidden = true/);
  assert.match(modal, /opened\?\.contains\(target\)/);
  assert.doesNotMatch(modal, /panel\.scrollHeight|panel\.style\.top|details\.open = true/);
  assert.match(styles, /V10 emergency repair: stable, always visible closeout controls/);
  assert.match(styles, /sws-closeout-v10-toolbox[\s\S]*?grid-template-columns: minmax\(0, 1\.6fr\)/);
  assert.match(styles, /sws-closeout-v3-rail > \.sws-closeout-v10-panel/);
  assert.match(styles, /\.sws-closeout-v10-panel\[hidden\] \{\s*display: none !important/);
});

test("V12 五类分类筛选和精选素材使用真实素材，空测试库示例不保存", () => {
  assert.match(modal, /availableMaterials\(\)/);
  assert.match(modal, /this\.offerExamples \? closeoutExampleMaterials\(\) : this\.allMaterials\(\)/);
  assert.match(modal, /\{ key: "flashnote", name: "浮记" \}/);
  assert.match(modal, /sws-closeout-page-filter/);
  assert.doesNotMatch(modal, /createEl\("select",/);
  assert.match(modal, /\.slice\(0, 3\)/);
  assert.match(modal, /\.slice\(0, this\.visibleMaterialLimit\)/);
  assert.match(modal, /this\.visibleMaterialLimit \+= 4/);
  assert.match(styles, /--sws-font-body/);
  assert.match(styles, /sws-closeout-page-host/);
  assert.match(styles, /font: 400 16px\/1\.95 var\(--sws-font-body/);
  assert.match(modal, /\{ key: "thought", name: "思论" \}/);
  assert.match(modal, /\{ key: "todo", name: "待办" \}/);
  assert.match(modal, /\{ key: "project", name: "项目" \}/);
  assert.match(modal, /\{ key: "focus", name: "专注" \}/);
  assert.match(modal, /this\.startDemo\(\)/);
});
test("V7 浮层实色不透明且列表分组有信息层级", () => {
  assert.match(styles, /--sws-closeout-inspector-solid: #ffffff/);
  assert.match(styles, /--sws-closeout-inspector-solid: #28292e/);
  assert.match(styles, /background: var\(--sws-closeout-inspector-solid\) !important/);
  assert.match(styles, /opacity: 1 !important/);
  assert.match(styles, /backdrop-filter: none !important/);
  assert.match(styles, /\.sws-closeout-v7-demo-header/);
  assert.match(styles, /\.sws-closeout-v7-demo-items/);
  assert.match(styles, /\.sws-closeout-v7-demo-count/);
  assert.match(styles, /\.sws-closeout-v7-item-title/);
  assert.match(modal, /example\.title\.startsWith\(example\.time \+ " "\)/);
  assert.match(modal, /if \(meta\) info\.createSpan/);
});

test("V5 icon 按钮没有原生 title 双重 tooltip，保留可访问名称", () => {
  const iconFactory = modal.slice(modal.indexOf("function iconButton"), modal.indexOf("function wikilinkLabel"));
  assert.match(iconFactory, /"aria-label": label/);
  assert.doesNotMatch(iconFactory, /title:/);
  assert.doesNotMatch(modal, /setAttribute\("title"/);
  assert.match(modal, /setAttribute\("aria-label"/);
  assert.match(modal, /"aria-pressed"/);
});

test("素材与关键事件按需展开，自动撰写事件标题且保留来源", () => {
  assert.match(modal, /this\.sourceDetails = toolbar\.createDiv\("sws-closeout-v2-tool"\)/);
  assert.match(modal, /closeoutSentence\(material\)/);
  assert.match(modal, /this\.selectMaterial\(material\.id, sentence\)/);
  assert.match(modal, /this\.unselectMaterial\(material\.id\)/);
  assert.match(modal, /closeoutEventTitle\(material\)/);
  assert.match(modal, /material\?\.source \? \[material\.source\]/);
  assert.match(modal, /handle\.draggable = true/);
  assert.match(modal, /draft\.title\.trim\(\)/);
  assert.match(modal, /this\.autoGenerated = false/);
  assert.match(modal, /this\.managedParagraphs\.get\(id\)/);
});

test("addClass 单次调用不得包含多个用空格分隔的类名，避免实际 DOM 初始化中断", () => {
  assert.doesNotMatch(modal, /\.addClass\("[^"]*\s+[^"]*"\)/);
  assert.match(modal, /undo\.addClass\("sws-closeout-v4-action"\);\s*undo\.addClass\("sws-closeout-v8-undo"\)/);
});

test("V8 加入与撤销有独立按钮，源文是小图标，事件框自适应和键盘排序", () => {
  assert.match(modal, /undo = iconButton\(actions, "undo-2"/);
  assert.match(modal, /undo\.hidden = !chosen/);
  assert.match(modal, /this\.unselectMaterial\(example\.id\)/);
  assert.match(modal, /this\.managedParagraphs = this\.demoBackup\.managed/);
  assert.match(modal, /this\.record = removeManagedCloseoutParagraph\(this\.record, managed\)/);
  assert.match(modal, /iconButton\(wrap, "file-text", "查看原记录"\)/);
  assert.match(modal, /toggle\.setAttribute\("aria-expanded"/);
  assert.match(modal, /handle = iconButton\(top, "grip"/);
  assert.match(modal, /event\.key === "ArrowUp"/);
  assert.match(modal, /event\.key === "ArrowDown"/);
  assert.match(modal, /this\.refreshEventHeights\(\)/);
  assert.match(modal, /input\.style\.height = "auto"/);
  assert.match(styles, /sws-closeout-v8-sort/);
  assert.match(styles, /sws-closeout-v8-excerpt-body\[hidden\]/);
  assert.match(styles, /border-left: 1px solid #ececee/);
  assert.match(modal, /const demo = this\.offerExamples \? closeoutExampleMaterials\(\)\.length : 0/);
});

test("收卷只占必要的编辑高度，内部可滚动而不显示永久滚动条", () => {
  assert.match(modal, /attr: \{ rows: "3", "aria-label": this\.targetDate === todayDateOnly\(\) \? "今日实录"/);
  assert.match(modal, /Math\.max\(92, height\)/);
  assert.match(styles, /\.sws-daily-close-modal\.sws-closeout-v2 \{[^}]*height: auto;[^}]*min-height: 0;/s);
  assert.match(styles, /\.sws-daily-close-modal\.sws-closeout-v2 \.modal-content \{[^}]*scrollbar-width: none;/s);
  assert.match(styles, /\.sws-daily-close-modal\.sws-closeout-v2 \.modal-content::-webkit-scrollbar/);
  assert.match(styles, /textarea\.sws-closeout-v2-editor \{[^}]*min-height: 92px;/s);
  assert.doesNotMatch(modal, /写给未来的自己/);
});

test("仅本地测试库无真实素材时展示示例，且示例永不触发保存", () => {
  assert.match(modal, /adapter instanceof FileSystemAdapter/);
  assert.match(modal, /smart-workspace-test-vault/);
  assert.match(modal, /!materials\.some\(\(group\) => group\.items\.length\)/);
  assert.match(modal, /this\.offerExamples \? closeoutExampleMaterials\(\) : this\.allMaterials\(\)/);
  assert.match(modal, /closeoutExampleMaterials\(\)/);
  assert.match(modal, /this\.startDemo\(\)/);
  assert.match(modal, /this\.demoBackup = \{/);
  assert.match(modal, /this\.record = this\.demoBackup\.record/);
  assert.match(modal, /this\.recordInput\.value = this\.record/);
  const guard = modal.indexOf("if (this.demoActive) {\n      // Test examples can never reach");
  const save = modal.indexOf("const saved = await this.onConfirm");
  assert.ok(guard > 0 && save > guard, "demo guard precedes persistence callback");
  assert.match(modal, /this\.submitButton\.setText\(this\.demoActive \? "结束体验 · 不保存"/);
  assert.match(styles, /\.sws-closeout-v2-example-list/);
});

test("取消预览前置流程，仍然通过原有保存契约提交", () => {
  assert.match(modal, /this\.previewSurface\.hidden = !previewing/);
  assert.match(modal, /this\.submitButton\.hidden = !previewing/);
  assert.match(modal, /this\.backButton\.hidden = !previewing/);
  assert.match(modal, /if \(this\.busy \|\| this\.loading\) return/);
  assert.match(modal, /this\.submitButton = actions\.createEl\("button", \{ text: "完成实录"/);
  assert.match(modal, /this\.previewButton\.hidden = true/);
  assert.match(modal, /this\.onConfirm\(\{/);
  assert.match(modal, /keyEvents: this\.drafts\.map/);
  assert.match(modal, /record: this\.recordInput\.value/);
  assert.match(modal, /resultNote: this\.resultNote\.trim\(\)/);
});

test("只改变收卷弹窗外观，保留 Obsidian 原生 modal 几何和可访问焦点", () => {
  assert.match(modal, /this\.modalEl\.addClass\("sws-daily-close-modal"\)/);
  assert.match(modal, /this\.modalEl\.addClass\("sws-closeout-v2"\)/);
  assert.match(styles, /\.sws-daily-close-modal\.sws-closeout-v2/);
  assert.match(styles, /\.sws-daily-close-modal\.sws-closeout-v2 textarea\.sws-closeout-v2-editor/);
  assert.match(styles, /\.sws-closeout-v2-writing\[hidden\]/);
  assert.match(styles, /\.sws-closeout-v2-footer button\[hidden\]/);
  assert.match(modal, /"aria-label": this\.targetDate === todayDateOnly\(\) \? "今日实录"/);
  assert.match(modal, /"aria-pressed"/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)/);
});
