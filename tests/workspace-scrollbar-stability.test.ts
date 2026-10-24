import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { workspaceScrollThumb } from "../src/render/page-scrollbar.ts";

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const source = readFileSync(new URL("../src/render/page-scrollbar.ts", import.meta.url), "utf8");
const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");

test("every route has a fixed page-gutter width independent of the native scrollbar", () => {
  const rule = css.match(/:is\(\.workspace-leaf-content\[data-type="smart-workspace-view"\],[\s\S]*?\.workspace-leaf-content\[data-type="smart-homepage-view"\]\)\s*\.view-content\.smart-homepage-root\s*\{([^}]*)\}/);
  assert.ok(rule);
  assert.match(rule[1], /scrollbar-width:\s*none;/);
  assert.match(rule[1], /scrollbar-gutter:\s*auto;/);
  assert.match(rule[1], /padding-inline-end:\s*calc\(var\(--sws-space-2\) \+ 12px\);/);
  assert.match(css, /\.view-content\.smart-homepage-root::-webkit-scrollbar\s*\{\s*width:\s*0;/);
  assert.match(css, /\.sws-page-scroll-track\s*\{[^}]*width:\s*12px;/);
  assert.match(css, /\.workspace-leaf-content\.sws-page-scroll-managed \.sws-workspace-main\s*,/);
  assert.match(css, /scrollbar-width: none !important;/);
  assert.match(css, /\.sws-workspace-main::-webkit-scrollbar,/);
});

test("the native scrollbar is replaced by a working draggable page indicator", () => {
  assert.match(main, /this\.disposePageScrollbar = installWorkspacePageScrollbar\(this\.contentEl\)/);
  assert.match(main, /async onClose\(\): Promise<void>\s*\{\s*this\.disposePageScrollbar\?\.\(\)/);
  assert.match(source, /track\.setPointerCapture\(event\.pointerId\)/);
  assert.match(source, /scrollSource\.scrollTop = fraction \* latest\.range/);
  assert.match(source, /closest<HTMLElement>\("\.workspace-leaf-content"\)/);
  assert.match(source, /const actualScroller = \(\): HTMLElement =>/);
  assert.match(source, /scrollListenerHost\.addEventListener\("scroll", onScroll, \{ passive: true, capture: true \}\)/);
  assert.match(source, /scrollListenerHost\.removeEventListener\("scroll", onScroll, true\)/);
  assert.match(source, /observer\.disconnect\(\)/);
  assert.deepEqual(workspaceScrollThumb(690, 690, 0, 690), {height:690, top:0, range:0, travel:0});
  const bottom = workspaceScrollThumb(1800, 690, 1110, 690);
  assert.equal(bottom.top, bottom.travel);
  assert.equal(workspaceScrollThumb(10000, 600, 0, 100).height, 28);
});

test("Calendar keeps internal scrolling and the custom page thumb stays hidden", () => {
  assert.match(css, /\.sws-calendar-week-scroll\s*\{[^}]*overflow-y:\s*auto;/);
  assert.match(css, /\.smart-homepage-root \.smart-workspace-content\[data-smart-workspace-level="calendar"\]\s*\{[^}]*overflow:\s*hidden;/);
  assert.match(css, /\.sws-page-scroll-track\.is-calendar\s*\{ display:\s*none;/);
  assert.match(source, /dataset\.smartWorkspaceLevel === "calendar"/);
  assert.doesNotMatch(css, /\.sws-workspace-main\s*\{[^}]*overflow-y:\s*(?:auto|scroll)/);
});
