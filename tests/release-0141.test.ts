import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { latestRawMetricRecord, projectAutoColumns, rawFiveDayMetricSeries } from "../src/render/projects.ts";
import { literalRecordText } from "../src/data/statistics.ts";
import { removeProjectMetricState } from "../src/data/project-storage.ts";
import { cloneDefaultSettings, migrateSettingsData } from "../src/settings/model.ts";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("0.14.1 auto columns follows Project container width and clamps to 1..6", () => {
  assert.equal(projectAutoColumns(180), 1);
  assert.equal(projectAutoColumns(540), 2);
  assert.equal(projectAutoColumns(1200), 4);
  assert.equal(projectAutoColumns(1440), 4);
  assert.equal(projectAutoColumns(1720), 5);
  assert.equal(projectAutoColumns(5000), 6);
});

test("Project Card raw preview ignores future and judged values while preserving missing days", () => {
  const records = [
    { metricId: "m", date: "2026-09-07", value: 2 },
    { metricId: "m", date: "2026-09-09", value: 8 },
    { metricId: "m", date: "2026-09-12", value: 99 }
  ] as any;
  assert.equal(latestRawMetricRecord(records, "m", "2026-09-11")?.value, 8);
  assert.deepEqual(rawFiveDayMetricSeries(records, "m", "2026-09-11").map((point) => point.value), [2, null, 8, null, null]);
});

test("metric deletion removes definition records featured and weight-bearing metric state", () => {
  const sidecar = {
    metrics: [{ id: "keep", weight: 1 }, { id: "drop", weight: 9 }],
    records: [{ metricId: "drop", value: 1 }, { metricId: "keep", value: 2 }],
    featuredMetricIds: ["drop", "keep"]
  } as any;
  removeProjectMetricState(sidecar, "drop");
  assert.deepEqual(sidecar.metrics.map((metric: any) => metric.id), ["keep"]);
  assert.deepEqual(sidecar.records.map((record: any) => record.metricId), ["keep"]);
  assert.deepEqual(sidecar.featuredMetricIds, ["keep"]);
});

test("Project delete and metric delete use confirmation current-day cleanup and recoverable trash", () => {
  const main = source("../src/main.ts");
  const storage = source("../src/data/project-storage.ts");
  assert.match(main, /确认删除项目「\$\{project\.name\}」/);
  assert.match(main, /hasChildren[\s\S]{0,180}请先处理子项目/);
  assert.match(main, /clearTodayProjectActionReferences/);
  assert.match(storage, /app\.vault\.trash\(bodyFile, true\)/);
  const trashHelper = storage.slice(storage.indexOf("trashProjectStorage"), storage.indexOf("export async function upsertProjectMetricSidecarRecord"));
  assert.match(trashHelper, /\.smart-workspace\/trash\/project-storage/);
  assert.match(trashHelper, /adapter\.remove\(machinePath\)/);
  assert.doesNotMatch(trashHelper, /cover\.path/);
});

test("Month full literal record and enterable five-tone hover contract is present", () => {
  assert.equal(literalRecordText({ record: ["第一行", "第二行", "第三行", "第四行"], recordRaw: "" }), "第一行\n第二行\n第三行\n第四行");
  const renderer = source("../src/render/statistics.ts");
  const tooltip = source("../src/render/statistics-tooltip.ts");
  const styles = source("../styles.css");
  assert.match(renderer, /literalRecordText\(day\)/);
  assert.match(tooltip, /hoverIntentMs\s*=\s*1000/);
  assert.match(tooltip, /pointerenter/);
  assert.match(tooltip, /pointerleave/);
  assert.doesNotMatch(tooltip, /hideDelayMs|hideSoon|mousemove/);
  assert.match(styles, /max-height:\s*58vh/);
  assert.match(styles, /\.is-record[^}]*overflow-y:\s*auto/);
  for (const tone of ["orange", "purple", "blue", "green", "gray"]) assert.match(styles, new RegExp(`tone-${tone}`));
});

test("0.14.1 settings migrate old manual count safely and default hover purple", () => {
  const defaults = cloneDefaultSettings();
  assert.equal(defaults.projectGridAutoColumns, true);
  assert.equal(defaults.statisticsMonthHoverTone, "purple");
  assert.equal(defaults.statisticsMonthHoverDelaySeconds, 1);
  const migrated = migrateSettingsData({ schemaVersion: 16, projectGridDensity: 4 });
  assert.equal(migrated.projectGridDensity, 4);
  assert.equal(migrated.projectGridAutoColumns, true);
  assert.equal(migrated.statisticsMonthHoverTone, "purple");
  assert.equal(migrated.statisticsMonthHoverDelaySeconds, 1);
});
