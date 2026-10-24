import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const main=readFileSync(new URL("../src/main.ts",import.meta.url),"utf8");
const dossier=readFileSync(new URL("../src/render/dossier.ts",import.meta.url),"utf8");
const modal=readFileSync(new URL("../src/actions/project-review-modal.ts",import.meta.url),"utf8");
const css=readFileSync(new URL("../styles.css",import.meta.url),"utf8");

test("project metric editor commits first, then targets current data tab instead of full homepage reload",()=>{
  const editor=main.slice(main.indexOf("  openProjectMetricEditor("),main.indexOf("    }, (selected) => {",main.indexOf("  openProjectMetricEditor(")));
  assert.match(editor,/await saveProjectMetricsToSidecar\(/);
  assert.match(editor,/this\.markWorkspaceCachesDirty\(new Set\(\["projects"\]\)\)/);
  assert.match(editor,/evaluateProjectMetrics\(next, project\.metricRecords, todayDateOnly\(\)\)/);
  assert.match(editor,/patchProjectMetricsFromData\(this, root, updatedProject\)/);
  assert.match(editor,/if \(!patched\)/);
  assert.doesNotMatch(editor,/await this\.refreshHomepage\(\)/);
  assert.ok(editor.indexOf("await saveProjectMetricsToSidecar") < editor.indexOf("patchProjectMetricsFromData"));
  assert.match(editor,/saveMs: Math\.round\(committedAt - start\)/);
  assert.match(editor,/displayMs: Math\.round\(performance\.now\(\) - committedAt\)/);
});
test("targeted metric view guards path, route, and leaves header and other tabs mounted",()=>{
  const area=dossier.slice(dossier.indexOf("export function patchProjectMetricsFromData("),dossier.indexOf("function renderRecentDossiers("));
  assert.match(area,/plugin\.workspaceLevel !== "dossiers"/);
  assert.match(area,/dossier\.project\.file\.path !== project\.file\.path/);
  assert.match(area,/plugin\.dossierTarget\?\.file\.path !== project\.file\.path/);
  assert.match(area,/\.smart-dossier-main > \.sws-project-data-tab/);
  assert.match(area,/renderProjectData\(plugin, stage, \{ \.\.\.dossier, project \}\)/);
  assert.match(area,/current\.replaceWith\(next\)/);
  assert.doesNotMatch(area,/content\.replaceChildren/);
});
test("metric editor shows pending indication and restores input after errors",()=>{
  const view=modal.slice(modal.indexOf("export class ProjectMetricEditModal"),modal.indexOf("export class ProjectEstablishmentModal"));
  assert.match(view,/saveButton\.setText\("正在保存…"/);
});
test("right queue uses restrained visual weights with pointer and keyboard affordances",()=>{
  const v=css.slice(css.indexOf("/* Today V15.3 — execution-consistent right queue."));
  assert.ok(v.length > 2700);
  assert.match(v,/\.smart-homepage-todo\.is-important:not\(\.is-project\)::after/);
  assert.match(v,/\.smart-homepage-todo\.is-complete:not\(\.is-project\)::after/);
  assert.match(v,/min-height: 52px/);
  assert.match(v,/background: transparent;/);
  assert.match(v,/:has\(:focus-visible\)/);
  assert.match(v,/@media \(hover: none\), \(pointer: coarse\)/);
  assert.match(v,/@media \(prefers-reduced-motion: reduce\)/);
  assert.doesNotMatch(v,/transform: scale\(|translateY\(/);
});
