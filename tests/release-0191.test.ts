import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { RenderInstrumentation } from "../src/data/render-instrumentation.ts";
import { resolveQuickCaptureIdentity, FOCUSED_FLASHNOTE_CAPTURE_SCRIPT } from "../src/actions/focused-flashnote-capture.ts";

test("0.19.1 identity resolver always supplies bundled default and custom fallback", () => {
  assert.deepEqual(resolveQuickCaptureIdentity({ mode: "default", bundledPath: "C:\\plugin\\assets\\obsidian.png", bundledExists: true }), {
    mode: "default", primaryPath: "C:\\plugin\\assets\\obsidian.png", fallbackPath: "C:\\plugin\\assets\\obsidian.png", sourceKind: "bundled", bundledExists: true, customExists: false
  });
  assert.equal(resolveQuickCaptureIdentity({ mode: "custom", bundledPath: "C:\\plugin\\assets\\obsidian.png", bundledExists: true, customPath: "C:\\vault\\.smart-workspace\\assets\\quick-capture\\identity.png", customExists: true }).sourceKind, "custom");
  assert.equal(resolveQuickCaptureIdentity({ mode: "custom", bundledPath: "C:\\plugin\\assets\\obsidian.png", bundledExists: true, customPath: "C:\\missing.png", customExists: false }).sourceKind, "custom-fallback");
  assert.equal(resolveQuickCaptureIdentity({ mode: "hidden", bundledPath: "C:\\plugin\\assets\\obsidian.png", bundledExists: true }).sourceKind, "hidden");
});

test("0.19.1 managed identity copy validates extension and stores Vault-relative path", () => {
  const settings = readFileSync(new URL("../src/settings/tab.ts", import.meta.url), "utf8");
  assert.match(settings, /QUICK_CAPTURE_MANAGED_IDENTITY_FOLDER = "\.smart-workspace\/assets\/quick-capture"/);
  assert.match(settings, /copyQuickCaptureImageBytesIntoVault/);
  assert.match(settings, /quickCaptureManagedIdentityPath/);
  assert.match(settings, /writeBinary\(target, arrayBuffer\)/);
});

test("0.19.2 Calendar presentation instrumentation reports visible latency and zero full-surface animation", () => {
  const instrumentation = new RenderInstrumentation();
  const generation = instrumentation.beginCalendarPresentation("overview", "agenda", 100);
  const sample = instrumentation.markCalendarPresentationVisible(generation, 116)!;
  assert.equal(sample.inputToVisibleMs, 16);
  assert.equal(sample.fullSurfaceAnimations, 0);
  assert.equal(sample.monthModelBuildCount, 0);
  assert.deepEqual(instrumentation.calendarPresentationSnapshot().latest, sample);
  assert.equal(instrumentation.calendarPresentationEventSnapshot().map((event) => event.name).join(","), "calendar.presentation.input,calendar.presentation.visible");
  const cancelled = instrumentation.beginCalendarPresentation("agenda", "overview", 400);
  instrumentation.cancelCalendarPresentation(cancelled);
  assert.equal(instrumentation.calendarPresentationSnapshot().count, 1);
});

test("0.19.1 Calendar has persistent shell and no old geometry animation", () => {
  const calendar = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(calendar, /CalendarMonthModel/);
  assert.match(calendar, /patchDayInspector/);
  assert.match(readFileSync(new URL("../src/render/calendar-week-scroll.ts", import.meta.url), "utf8"), /calendar-resize-observer-callback/);
  assert.doesNotMatch(styles, /scaleX\(/);
  assert.match(styles, /sws-calendar-stage/);
  assert.doesNotMatch(styles, /translateX\(-8px\)/);
});

test("0.19.1 WPF identity layers are siblings and hidden mode collapses only the slot", () => {
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /identityCanvas\.Children\.Add\(\$identityVector\)/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /identityCanvas\.Children\.Add\(\$identityImage\)/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /slotVisibility=Collapsed/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /finalImageLayerOpacity=/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /MinHeight=0/);
});
