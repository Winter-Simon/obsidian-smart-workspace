import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

test("公共 Modal textarea 紧凑且允许纵向调整，普通 input 不继承 textarea 高度", () => {
  assert.match(styles, /--sws-textarea-min-height:\s*80px/);
  assert.match(styles, /\.smart-workspace-modal textarea\s*\{[\s\S]*?min-height:\s*var\(--sws-textarea-min-height\)[\s\S]*?max-height:\s*60vh[\s\S]*?resize:\s*vertical/);
  assert.match(styles, /\.smart-workspace-modal input\[type=\"text\"\][\s\S]*?box-sizing:\s*border-box/);
  assert.match(styles, /\.smart-diary-editor-record\s*\{[\s\S]*?min-height:\s*8rem[\s\S]*?resize:\s*vertical/);
});

test("浮记独立使用三行 compact modal，其他 multiline 默认值保持五行", async () => {
  const { readFile } = await import("node:fs/promises");
  const [modals, main] = await Promise.all([
    readFile(new URL("../src/actions/modals.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/main.ts", import.meta.url), "utf8")
  ]);
  assert.match(modals, /area\.inputEl\.rows = this\.options\.rows \?\? 5/);
  assert.match(main, /rows: 3,[\s\S]*className: "sws-flashnote-modal",[\s\S]*initialValue,[\s\S]*keepOpenOnError: true/);
  assert.match(main, /afterClose|restoreWindowAfterNotification\(notificationContext\)/);
  assert.match(styles, /\.sws-flashnote-modal textarea\.smart-homepage-modal-input\s*\{[^}]*min-height:\s*0[^}]*max-height:\s*10rem[^}]*resize:\s*vertical/s);
});

test("Modal 保留可调 alpha，月统计 tooltip 至少 95% 实体背景，内容不使用整体 opacity", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.match(styles, /\.modal:has\(> \.modal-content\.smart-workspace-modal\)/);
  assert.match(styles, /--sws-modal-opacity,\s*100%/);
  assert.match(styles, /--sws-modal-solid-surface:\s*var\(--color-base-00, var\(--sws-surface-raised\)\)/);
  assert.match(styles, /\.theme-dark :is\(\.smart-homepage-root, \.smart-workspace-modal, \.smart-homepage-settings, \.sws-focus-source-popover, \.sws-statistics-tooltip\)[\s\S]*--sws-surface-raised:/);
  assert.match(styles, /\.theme-light :is\(\.smart-homepage-root, \.smart-workspace-modal, \.smart-homepage-settings, \.sws-focus-source-popover, \.sws-statistics-tooltip\)[\s\S]*--sws-surface-raised:\s*var\(--sws-surface-solid\)/);
  assert.doesNotMatch(styles, /--sws-modal-solid-surface:\s*#(?:ffffff|202124)/i);
  assert.match(styles, /\.sws-statistics-tooltip[^}]*--sws-modal-opacity,\s*100%/s);
  assert.doesNotMatch(styles, /\.smart-workspace-modal[^}]*\bopacity\s*:/s);
  assert.match(main, /document\.body\.style\.setProperty\("--sws-modal-opacity", `\$\{this\.settings\.modalOpacity\}%`\)/);
  assert.match(main, /document\.body\.style\.removeProperty\("--sws-modal-opacity"\)/);
});

test("月统计 tooltip 五种 tone 在 Light 与 Dark 都使用不含主题 alpha 的实色基底", () => {
  const tooltipStyles = styles.slice(styles.indexOf(".sws-statistics-tooltip {"), styles.indexOf(".sws-statistics-tooltip .is-title"));
  for (const tone of ["orange", "purple", "blue", "green", "gray"]) {
    assert.match(styles, new RegExp(`\\.sws-statistics-tooltip\\.tone-${tone} \\{[^}]*--sws-statistics-tooltip-solid-surface:\\s*#[0-9a-f]{6}`, "i"));
    assert.match(styles, new RegExp(`\\.theme-dark \\.sws-statistics-tooltip\\.tone-${tone} \\{[^}]*--sws-statistics-tooltip-solid-surface:\\s*#[0-9a-f]{6}`, "i"));
  }
  assert.match(tooltipStyles, /--sws-statistics-tooltip-surface: color-mix\(in srgb, var\(--sws-surface-raised\) 92%, var\(--sws-statistics-tooltip-solid-surface\)\)/);
  assert.match(tooltipStyles, /background:\s*color-mix\(in srgb, var\(--sws-statistics-tooltip-surface\) max\(95%, var\(--sws-modal-opacity,\s*100%\)\), transparent\)/);
  assert.doesNotMatch(tooltipStyles, /rgb\(from var\(--background-primary\)/);
});
