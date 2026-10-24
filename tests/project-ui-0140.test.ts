import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("Project columns default to auto and manual +/- persists without full refresh", () => {
  const projects = source("../src/render/projects.ts");
  const main = source("../src/main.ts");
  const styles = source("../styles.css");
  assert.match(projects, /text: "自动"/);
  assert.match(projects, /new ResizeObserver/);
  assert.match(projects, /projectAutoColumns/);
  assert.match(projects, /setProjectGridColumns\(false, next\)/);
  assert.match(projects, /cardCache/);
  assert.match(projects, /projectKey\(project\)/);
  const setter = main.slice(main.indexOf("setProjectGridColumns"), main.indexOf("isThoughtExpanded"));
  assert.match(setter, /projectGridAutoColumns = auto/);
  assert.match(setter, /void this\.saveSettings\(\)/);
  assert.doesNotMatch(setter, /refreshHomepage/);
  assert.match(styles, /data-effective-columns="3"[\s\S]*data-effective-columns="6"/);
  assert.doesNotMatch(styles, /\.sws-project-card-grid[\s\S]{0,500}transform:\s*scale/);
});

test("Project todo ordinal occupies the first grid track without phantom drag gutter", () => {
  const styles = source("../styles.css");
  const dossier = source("../src/render/dossier.ts");
  assert.match(styles, /\.sws-project-local-todo \{ grid-template-columns: 2\.05rem auto minmax\(0,1fr\) auto; \}/);
  assert.match(styles, /\.sws-project-todo-order \{[\s\S]*?text-align:left/);
  assert.doesNotMatch(styles, /\.sws-project-local-todo \{ grid-template-columns: 3\.2rem/);
  assert.match(dossier, /row\.createSpan\(\{ text: orderLabel, cls: "sws-project-todo-order"/);
  assert.ok(dossier.indexOf('row.createSpan({ text: orderLabel') < dossier.indexOf('const checkbox = row.createEl("input", { type: "checkbox" })'));
});

test("Project key metric rows have no overlapping baselines or duplicate borders", () => {
  const styles = source("../styles.css");
  assert.match(styles, /\.sws-project-v4-fact-item \{[^}]*align-items:center;[^}]*border-bottom:0/);
  assert.match(styles, /\.sws-project-v4-fact-item \.sws-project-v4-fact-row \{[^}]*border:0; align-items:center/);
  assert.match(styles, /\.sws-project-v4-fact-item \.sws-project-metric-row-identity \{ gap:3px; line-height:1\.35/);
});

test("Execution quick add renders before todos", () => {
  const text = source("../src/render/dossier.ts");
  const view = text.split("export async function renderProjectOverviewV2")[1];
  assert.ok(view.indexOf("const entry = primary.createDiv") < view.indexOf("const tasks = primary.createEl"));
});

test("Dossier chart and records occupy separate responsive columns and state changes patch locally", () => {
  const dossier = source("../src/render/dossier.ts");
  const main = source("../src/main.ts");
  const recordSection = dossier.slice(dossier.indexOf('const recordWrap = side.createDiv("sws-project-v6-records")'), dossier.indexOf('renderMetricCalculationDetails(side'));
  assert.match(recordSection, /renderMetricRecords\(plugin, recordWrap, data, evaluation\)/);
  const chartSection = dossier.slice(dossier.indexOf('const card = columns.createDiv("sws-project-v6-chart-card")'), dossier.indexOf('const side = columns.createEl("aside"'));
  assert.doesNotMatch(chartSection, /renderMetricRecords/);
  assert.match(dossier, /export function patchProjectDataPanel/);
  assert.match(dossier, /lastDossierData\?\.type === "project"/);
  assert.match(dossier, /current\.replaceChildren\(\.\.\.Array\.from\(fresh\.childNodes\)\)/);
  for (const name of ["setDossierMetricSelection", "setDossierMetricRange", "setDossierMetricRecordsExpanded", "setDossierTab", "setDossierSidebarExpanded"]) {
    const start = main.indexOf(`async ${name}`);
    const end = ["\n  async ", "\n  private ", "\n  get", "\n  set", "\n  is"]
      .map((marker) => main.indexOf(marker, start + 8)).filter((index) => index > start).sort((left, right) => left - right)[0] ?? -1;
    const method = main.slice(start, end < 0 ? start + 1200 : end);
    assert.doesNotMatch(method, /await this\.refreshHomepage\(\)/, `${name} must stay local`);
  }
});
