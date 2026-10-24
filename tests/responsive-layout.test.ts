import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("wide desktop routes share one content-axis contract while Calendar stays viewport-owned", () => {
  const styles = source("../styles.css");

  assert.match(styles, /--sws-layout-reading-max:\s*1580px/);
  assert.match(styles, /--sws-layout-work-max:\s*1720px/);
  assert.match(styles, /--sws-layout-grid-max:\s*1680px/);
  assert.match(styles, /--sws-layout-wide-gutter:\s*clamp\(16px, 2vw, 36px\)/);
  assert.match(styles, /@container smart-homepage-page \(min-width: 1500px\)/);

  for (const level of ["dispatch", "week", "review", "projects", "dossiers", "statistics", "journey"]) {
    assert.match(styles, new RegExp(`data-smart-workspace-level="${level}"`));
  }
  assert.match(styles, /\.sws-workspace-main > \.smart-homepage-header[\s\S]*?max-width:\s*var\(--sws-layout-work-max\)/);
  assert.match(styles, /max-width:\s*var\(--sws-route-content-max\)/);
  const wideContract = styles.slice(
    styles.indexOf("@container smart-homepage-page (min-width: 1500px)"),
    styles.indexOf("@container smart-homepage-page (min-width: 1900px)")
  );
  assert.doesNotMatch(wideContract, /data-smart-workspace-level="calendar"/);
});

test("masthead width stays route-stable while content widths vary by route", () => {
  const styles = source("../styles.css");
  assert.match(styles, /\.sws-workspace-main > \.smart-homepage-header[\s\S]*?max-width:\s*var\(--sws-layout-work-max\)/);
  assert.match(styles, /data-smart-workspace-level="review"[\s\S]*?--sws-route-content-max:\s*var\(--sws-layout-reading-max\)/);
  assert.match(styles, /data-smart-workspace-level="projects"[\s\S]*?--sws-route-content-max:\s*var\(--sws-layout-work-max\)/);
  assert.match(styles, /data-smart-workspace-level="journey"[\s\S]*?--sws-route-content-max:\s*var\(--sws-layout-grid-max\)/);
});

test("browser QA matrix explicitly covers 1080p, 2K, and 4K route-shell geometry", () => {
  const browser = source("./route-shell-browser.mjs");
  for (const size of ["1920,1080", "2560,1440", "3840,2160"]) assert.match(browser, new RegExp(size));
  assert.match(browser, /scrollWidth<=node\.clientWidth\+1/);
  assert.match(browser, /for\(const key of \['root','main','content'\]\)/);
});

test("shared card tokens define the visual contract used by Project and Achievements", () => {
  const styles = source("../styles.css");
  assert.match(styles, /--sws-radius-card:\s*12px/);
  assert.match(styles, /--sws-radius-panel:\s*14px/);
  assert.match(styles, /--sws-card-hover-shadow:/);
  assert.match(styles, /\.smart-workspace-content\s*\{[^}]*min-width:\s*0[^}]*overflow-x:\s*clip/);
  assert.match(styles, /\.sws-week-workbench-side \.sws-week-card[^}]*border-radius:\s*var\(--sws-radius-panel\)/);
  assert.match(styles, /\.sws-weekly-rhythm[^}]*border-radius:\s*var\(--sws-radius-panel\)/);
  assert.match(styles, /\.sws-project-card\s*\{[\s\S]*?border-radius:\s*var\(--sws-radius-card\)/);
  assert.match(styles, /\.sws-achievement-badge\s*\{[\s\S]*?border-radius:\s*var\(--sws-radius-card\)/);
});

