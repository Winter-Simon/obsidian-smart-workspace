import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("Project Card metric buttons reset intrinsic control geometry", async () => {
  const styles = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  const row = styles.slice(styles.indexOf(".smart-workspace-project-situation-card button.sws-project-mini-trend"), styles.indexOf(".sws-project-mini-identity"));
  assert.match(row, /width:\s*100%/);
  assert.match(row, /height:\s*auto/);
  assert.match(row, /min-height:\s*0/);
  assert.match(row, /box-sizing:\s*border-box/);
  assert.match(row, /white-space:\s*normal/);
  assert.match(row, /overflow:\s*visible/);
  assert.match(row, /appearance:\s*none/);
  assert.doesNotMatch(row, /max-height:/);
});

test("Project Card owns metric breakpoints and reflows before shrinking", async () => {
  const styles = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(styles, /\.smart-workspace-project-situation-card\s*\{[\s\S]*container-type:\s*inline-size;[\s\S]*container-name:\s*sws-project-card/);
  assert.match(styles, /@container sws-project-card \(max-width:\s*48rem\)[\s\S]*grid-template-areas:\s*"identity identity" "reading target" "chart chart"/);
  assert.match(styles, /@container sws-project-card \(max-width:\s*28rem\)[\s\S]*grid-template-areas:\s*"identity" "reading" "target" "chart"/);
  assert.doesNotMatch(styles, /@container smart-department-work \(max-width: 560px\)[\s\S]*sws-project-mini-trend/);
});

test("metric labels and rows are allowed to grow without clipping", async () => {
  const styles = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  const region = styles.slice(styles.indexOf(".sws-project-mini-identity"), styles.indexOf(".sws-metric-spark-line"));
  assert.match(region, /min-width:\s*0/);
  assert.match(region, /overflow-wrap:\s*anywhere/);
  assert.doesNotMatch(region, /overflow:\s*hidden/);
  assert.doesNotMatch(region, /text-overflow:\s*ellipsis/);
});
