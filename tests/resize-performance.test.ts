import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("responsive observers coalesce sidebar-driven resize bursts and stop after detachment", () => {
  const split = source("../src/render/split.ts");
  const projects = source("../src/render/projects.ts");
  const dossier = source("../src/render/dossier.ts");
  for (const renderer of [split, projects, dossier]) {
    assert.match(renderer, /requestAnimationFrame/);
    assert.match(renderer, /isConnected/);
    assert.match(renderer, /observer\.disconnect\(\)/);
  }
  assert.match(projects, /Math\.abs\(width - lastAppliedWidth\) < 1/);
  assert.match(dossier, /Math\.abs\(width - lastRenderedWidth\) < 1/);
});

test("calendar inspector 恢复短入退场动效而月历网格保持静态", () => {
  const calendar = source("../src/render/calendar.ts");
  const styles = source("../styles.css");
  const inspectorPatch = calendar.slice(calendar.indexOf("async function patchDayInspector"), calendar.indexOf("function renderCalendarToolbar"));
  assert.match(inspectorPatch, /closing\.addClass\("is-closing"\)/);
  assert.match(inspectorPatch, /window\.setTimeout\(finish, 145\)/);
  assert.match(styles, /sws-calendar-day-inspector\.is-opening\s*\{\s*animation:\s*sws-inspector-soft-open 180ms/);
  assert.match(styles, /sws-calendar-day-inspector\.is-closing\s*\{\s*animation:\s*sws-inspector-soft-close 140ms/);
  assert.doesNotMatch(styles, /\.sws-calendar-overview-grid\s*\{[^}]*animation:/);
});
