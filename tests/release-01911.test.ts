import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("weekly node title/date/weekday/badge content determines button height", () => {
  const css = source("../styles.css");
  const reset = css.match(/\.smart-homepage-root button\.sws-weekly-node \{([^}]+)\}/)?.[1] ?? "";
  for (const declaration of ["box-sizing: border-box", "height: auto", "min-height: 0", "max-height: none", "white-space: normal", "line-height: normal", "overflow: visible"]) {
    assert.ok(reset.split(";").map(value => value.trim()).includes(declaration), declaration);
  }
  const calendar = source("../src/render/calendar.ts");
  const node = calendar.slice(calendar.indexOf("function renderWeeklyNode("), calendar.indexOf("function renderWeeklyRhythmDay("));
  for (const part of ["title", "date", "weekday", "badge"]) assert.ok(node.includes(`sws-weekly-node-${part}`));
});

test("0.19.11 trend chart remains responsive without a horizontal scrolling contract", () => {
  const styles = source("../styles.css");
  assert.match(styles, /\.sws-statistics-trend-chart \{[^}]*min-width:\s*0[^}]*overflow-x:\s*hidden/);
  assert.match(styles, /\.sws-statistics-trend-svg \{[\s\S]*width:\s*100%;[\s\S]*max-width:\s*100%;[\s\S]*min-width:\s*0/);
  assert.doesNotMatch(styles, /\.sws-statistics-trend-svg \{[\s\S]{0,260}min-width:\s*900px/);
});

test("0.19.11 Week nodes group title and date metadata into one copy column", () => {
  const calendar = source("../src/render/calendar.ts");
  const styles = source("../styles.css");
  assert.match(calendar, /sws-weekly-node-copy[\s\S]*sws-weekly-node-title[\s\S]*sws-weekly-node-meta[\s\S]*sws-weekly-node-tail/);
  assert.match(styles, /\.sws-weekly-node-copy \{[^}]*min-width:\s*0/);
  assert.match(styles, /\.sws-weekly-node-title \{[^}]*text-overflow:\s*ellipsis[^}]*white-space:\s*nowrap/);
  assert.doesNotMatch(styles, /\.sws-weekly-node-badge \{[^}]*display:\s*none/);
});

test("0.19.11 weekly focus modal uses the shared solid surface and selection summary flow", () => {
  const modal = source("../src/actions/weekly-focus-modal.ts");
  const styles = source("../styles.css");
  assert.match(modal, /addClass\("smart-workspace-modal", "sws-weekly-focus-modal"\)/);
  assert.match(modal, /this\.selected = project;\s*this\.render\(\);/);
  assert.match(modal, /text: "更换"[\s\S]*this\.selected = null;\s*this\.render\(\);/);
  assert.match(modal, /sws-weekly-focus-project-title/);
  assert.match(styles, /\.sws-weekly-focus-project-option \{[^}]*height:\s*auto[^}]*min-height:\s*3\.2rem[^}]*white-space:\s*normal/);
  assert.match(styles, /\.sws-weekly-focus-selected-project \{[^}]*grid-template-columns:\s*auto minmax\(0, 1fr\) auto/);
});
