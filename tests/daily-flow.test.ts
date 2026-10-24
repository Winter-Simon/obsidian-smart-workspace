import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DAILY_FLOW_PALETTES, dailyFlowBoostEnvelope, dailyFlowSettings, dailyFlowSpeed } from "../src/render/daily-flow.ts";
import { DEFAULT_SETTINGS } from "../src/settings/model.ts";
import { SETTING_PLACEMENTS } from "../src/settings/presentation.ts";

test("Daily Flow defaults match the approved preview and never impose demonstration score", () => {
  assert.deepEqual(dailyFlowSettings(DEFAULT_SETTINGS), {
    dailyFlowTheme: "classic",
    dailyFlowBoostPercent: 18,
    dailyFlowSpeedCoefficient: 95,
    dailyFlowTrackHeight: 20,
    dailyFlowParticleRadius: 3
  });
  assert.ok(dailyFlowSpeed(0) < dailyFlowSpeed(20));
  assert.ok(dailyFlowSpeed(20) < dailyFlowSpeed(50));
  assert.ok(dailyFlowSpeed(50) < dailyFlowSpeed(80));
  assert.ok(dailyFlowSpeed(80) < dailyFlowSpeed(100));
  assert.equal(dailyFlowSpeed(-12), dailyFlowSpeed(0));
  assert.equal(dailyFlowSpeed(400), dailyFlowSpeed(100));
  assert.equal(dailyFlowSpeed(0, 250), 18);
  assert.equal(dailyFlowSpeed(100, 95), 113);
  assert.equal(dailyFlowSpeed(100, 0), 18);
  assert.equal(dailyFlowSpeed(100, 250), 268);
  assert.equal(dailyFlowSpeed(100, 500), 268);
  assert.equal(dailyFlowSpeed(50, 200), 18 + 200 * Math.pow(0.5, 1.35));
});

test("Daily Flow invalid settings are clamped, not allowed to overload the renderer", () => {
  assert.deepEqual(dailyFlowSettings({
    dailyFlowTheme: "nonexistent" as any,
    dailyFlowBoostPercent: 999,
    dailyFlowSpeedCoefficient: Infinity,
    dailyFlowTrackHeight: -18,
    dailyFlowParticleRadius: NaN
  }), { dailyFlowTheme: "classic", dailyFlowBoostPercent: 100, dailyFlowSpeedCoefficient: 95, dailyFlowTrackHeight: 8, dailyFlowParticleRadius: .3 });
  assert.equal(dailyFlowSettings({ ...DEFAULT_SETTINGS, dailyFlowSpeedCoefficient: -200 }).dailyFlowSpeedCoefficient, 0);
  assert.equal(dailyFlowSettings({ ...DEFAULT_SETTINGS, dailyFlowSpeedCoefficient: 900 }).dailyFlowSpeedCoefficient, 250);
});

test("all five styles have distinct, legible four-stop gradients and synchronized particle light color", () => {
  assert.deepEqual(Object.keys(DAILY_FLOW_PALETTES), ["classic", "mist", "dusk", "ice", "silver"]);
  const keys = new Set<string>();
  for (const palette of Object.values(DAILY_FLOW_PALETTES)) {
    assert.equal(palette.track.length, 2);
    assert.equal(palette.fill.length, 4);
    assert.equal(palette.particle.length, 3);
    for (const color of [...palette.track, ...palette.fill]) assert.match(color, /^#[0-9a-f]{6}$/i);
    keys.add(palette.fill.join("|"));
  }
  assert.equal(keys.size, 5);
  assert.equal(dailyFlowBoostEnvelope(0), 0);
  assert.equal(dailyFlowBoostEnvelope(230), 1);
  assert.equal(dailyFlowBoostEnvelope(849), 1);
  assert.ok(dailyFlowBoostEnvelope(1350) < 1);
  assert.ok(dailyFlowBoostEnvelope(1350) > 0);
  assert.equal(dailyFlowBoostEnvelope(2150), 0);
});

test("particle controls belong to Appearance / Progress and are wired to the existing score", () => {
  for (const key of ["dailyFlowTheme", "dailyFlowBoostPercent", "dailyFlowSpeedCoefficient", "dailyFlowTrackHeight", "dailyFlowParticleRadius"] as const) {
    assert.equal(SETTING_PLACEMENTS[key]?.section, "progress-style");
  }
  const tab = readFileSync("src/settings/tab.ts", "utf8");
  const render = readFileSync("src/render/workspace.ts", "utf8");
  const canvas = readFileSync("src/render/daily-flow.ts", "utf8");
  assert.match(tab, /this\.addDailyFlowSliders\(section\)/);
  assert.match(tab, /"dailyFlowTheme"/);
  assert.match(tab, /"dailyFlowBoostPercent"\), "dailyFlowBoostPercent", 0, 100/);
  assert.match(tab, /"dailyFlowSpeedCoefficient"\), "dailyFlowSpeedCoefficient", 0, 250/);
  assert.match(tab, /this\.scheduleSave\(true\)/);
  assert.match(render, /renderDailyFlow\(track, fill, value, plugin\.settings\)/);
  assert.match(render, /patchDailyFlow\(track, value, Number\.isFinite\(previous\) && value > previous\)/);
  assert.match(render, /patchDailyFlow\(track, report\.outcome\.score\)/);
  assert.match(canvas, /flow\.distance \+= dailyFlowSpeed\(flow\.actual, flow\.options\.dailyFlowSpeedCoefficient\) \* \(1 \+ flow\.boost\)/);
  assert.match(canvas, /doc\.addEventListener\("visibilitychange", flow\.onVisibility\)/);
  assert.match(canvas, /flow\.doc\.removeEventListener\("visibilitychange", flow\.onVisibility\)/);
  assert.match(canvas, /flow\.track\.isConnected/);
  assert.match(canvas, /prefers-reduced-motion/);
});
