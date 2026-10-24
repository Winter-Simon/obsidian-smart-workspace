import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyzeInteractionTrace } from "../src/data/interaction-analysis.ts";
import { localDeviceKey } from "../src/data/sync-device.ts";
import {
  INTERACTION_TRACE_FOLDER,
  cleanupInteractionTrace,
  InteractionTraceService,
  parseInteractionTraceJsonl,
  sanitizeInteractionTraceEvent,
  type InteractionTraceEvent
} from "../src/data/interaction-trace.ts";

class FakeAdapter {
  readonly files = new Map<string, string>();
  readonly folders = new Set<string>();
  writes = 0;
  appends = 0;
  failWriteOnce = false;

  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || this.folders.has(path);
  }
  async mkdir(path: string): Promise<void> {
    this.folders.add(path);
  }
  async write(path: string, data: string): Promise<void> {
    this.writes += 1;
    if (this.failWriteOnce) {
      this.failWriteOnce = false;
      throw new Error("simulated writer failure");
    }
    this.files.set(path, data);
  }
  async append(path: string, data: string): Promise<void> {
    this.appends += 1;
    this.files.set(path, (this.files.get(path) ?? "") + data);
  }
  async read(path: string): Promise<string> {
    const value = this.files.get(path);
    if (value === undefined) throw new Error("missing");
    return value;
  }
  async remove(path: string): Promise<void> {
    this.files.delete(path);
  }
  async list(path: string): Promise<{ files: string[]; folders: string[] }> {
    return {
      files: [...this.files.keys()].filter((item) => item.startsWith(path + "/")),
      folders: [...this.folders].filter((item) => item.startsWith(path + "/"))
    };
  }
}

test("interaction trace is local monthly append-only JSONL", async () => {
  const adapter = new FakeAdapter();
  let now = Date.parse("2026-09-18T10:00:00+08:00");
  const service = new InteractionTraceService(adapter as never, () => true, () => now);
  await service.initialize();
  service.trace({ event: "todo-toggle", surface: "workspace:dispatch", category: "execution", action: "complete", target: "todo", result: "success" });
  now += 1000;
  service.trace({ event: "metric-record", surface: "dossier:data", category: "execution", action: "record", target: "metric", result: "success" });
  await service.flush();

  const path = INTERACTION_TRACE_FOLDER + `/2026-09-${localDeviceKey()}.jsonl`;
  assert.equal(adapter.writes, 1);
  assert.equal(adapter.appends, 1);
  assert.equal(parseInteractionTraceJsonl(adapter.files.get(path) ?? "").length, 2);
});

test("privacy guard drops arbitrary content-like fields and unsafe tokens", () => {
  const event = sanitizeInteractionTraceEvent({
    timestamp: "2026-09-18T02:00:00.000Z",
    event: "project-edit",
    surface: "workspace:projects",
    category: "management",
    action: "edit",
    target: "项目：量子力学课程",
    subject: "传播子与 resolvent",
    note: "这是用户正文",
    projectName: "不能写入"
  });
  assert.ok(event);
  assert.equal(event.target, undefined);
  assert.deepEqual(Object.keys(event).sort(), ["action", "category", "event", "surface", "timestamp", "v"]);
  assert.doesNotMatch(JSON.stringify(event), /传播子|用户正文|量子力学|projectName|subject|note/);
});

test("disabled interaction trace performs no filesystem writes", async () => {
  const adapter = new FakeAdapter();
  const service = new InteractionTraceService(adapter as never, () => false, () => Date.parse("2026-09-18T02:00:00Z"));
  await service.initialize();
  service.trace({ event: "settings-open", surface: "settings", category: "management" });
  service.transitionSurface("workspace:dispatch");
  await service.flush();
  assert.equal(adapter.files.size, 0);
  assert.equal(adapter.folders.size, 0);
});

test("writer failure is swallowed and later trace events still persist", async () => {
  const adapter = new FakeAdapter();
  const service = new InteractionTraceService(adapter as never, () => true, () => Date.parse("2026-09-18T02:00:00Z"));
  await service.initialize();
  adapter.failWriteOnce = true;
  service.trace({ event: "todo-toggle", surface: "workspace:dispatch", category: "execution", action: "complete", result: "success" });
  await service.flush();
  service.trace({ event: "daily-close", surface: "workspace:dispatch", category: "execution", action: "today", result: "success" });
  await service.flush();

  const content = adapter.files.get(INTERACTION_TRACE_FOLDER + `/2026-09-${localDeviceKey()}.jsonl`) ?? "";
  assert.equal(parseInteractionTraceJsonl(content).length, 1);
  assert.match(content, /daily-close/);
});

test("surface transition records low-frequency open/close durations", async () => {
  const adapter = new FakeAdapter();
  let now = Date.parse("2026-09-18T02:00:00Z");
  const service = new InteractionTraceService(adapter as never, () => true, () => now);
  await service.initialize();
  service.transitionSurface("workspace:dispatch");
  now += 12_000;
  service.transitionSurface("dossier:history");
  now += 2500;
  service.closeSurface();
  await service.flush();

  const content = adapter.files.get(INTERACTION_TRACE_FOLDER + `/2026-09-${localDeviceKey()}.jsonl`) ?? "";
  const events = parseInteractionTraceJsonl(content);
  assert.deepEqual(events.map((event) => [event.event, event.surface, event.durationMs]), [
    ["surface-open", "workspace:dispatch", undefined],
    ["surface-close", "workspace:dispatch", 12_000],
    ["surface-open", "dossier:history", undefined],
    ["surface-close", "dossier:history", 2500]
  ]);
});

test("retention cleanup removes month files older than the local retention horizon", async () => {
  const adapter = new FakeAdapter();
  adapter.folders.add(INTERACTION_TRACE_FOLDER);
  adapter.files.set(INTERACTION_TRACE_FOLDER + "/2026-01.jsonl", "{}\n");
  adapter.files.set(INTERACTION_TRACE_FOLDER + "/2026-09.jsonl", "{}\n");
  await cleanupInteractionTrace(adapter as never, Date.parse("2026-09-18T02:00:00Z"));
  assert.equal(adapter.files.has(INTERACTION_TRACE_FOLDER + "/2026-01.jsonl"), false);
  assert.equal(adapter.files.has(INTERACTION_TRACE_FOLDER + "/2026-09.jsonl"), true);
});

test("high-value runtime instrumentation stays content-free and connected to real actions", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const focus = readFileSync(new URL("../src/focus/coordinator.ts", import.meta.url), "utf8");
  const settings = readFileSync(new URL("../src/settings/tab.ts", import.meta.url), "utf8");
  for (const event of ["todo-toggle", "daily-close", "weekly-state", "weekly-carry", "project-edit", "metric-record", "project-dispatch-submit", "dossier-tab"]) {
    assert.match(main, new RegExp(`event: [\"\']${event}[\"\']`));
  }
  assert.match(focus, /event: "focus-start"/);
  assert.match(focus, /event: "focus-finish"/);
  assert.match(focus, /event: "focus-cancel"/);
  assert.match(settings, /event: "settings-open"/);
  assert.match(settings, /event: "settings-change"/);
  const traceCalls = [...main.matchAll(/recordInteractionTrace\(\{([^}]+)\}\)/g)].map((match) => match[1] ?? "").join("\n");
  assert.doesNotMatch(traceCalls, /\.name|\.text|subject|note|description|title/);
});

test("analyzer reports usage, execution/management balance and basic friction signals", () => {
  const base = Date.parse("2026-09-18T02:00:00Z");
  const event = (offset: number, input: Omit<InteractionTraceEvent, "v" | "timestamp">): InteractionTraceEvent => ({
    v: 1,
    timestamp: new Date(base + offset).toISOString(),
    ...input
  });
  const events: InteractionTraceEvent[] = [
    event(0, { event: "surface-open", surface: "workspace:dispatch", category: "navigation" }),
    event(4000, { event: "surface-close", surface: "workspace:dispatch", category: "navigation", durationMs: 4000 }),
    event(5000, { event: "modal-close", surface: "workspace:review", category: "management", action: "project-review", result: "cancel" }),
    event(6000, { event: "todo-toggle", surface: "workspace:dispatch", category: "execution", action: "complete", target: "todo", result: "success" }),
    event(8000, { event: "todo-toggle", surface: "workspace:dispatch", category: "execution", action: "complete", target: "todo", result: "success" })
  ];
  const result = analyzeInteractionTrace(events, base + 10_000, 14);
  assert.equal(result.categories.execution, 2);
  assert.equal(result.categories.management, 1);
  assert.equal(result.executionManagementRatio, 2);
  assert.equal(result.friction.quickExits, 1);
  assert.equal(result.friction.abandonedModals, 1);
  assert.equal(result.friction.repeatedTriggers, 1);
  assert.deepEqual(result.surfaceUsage.find((item) => item.surface === "workspace:dispatch"), {
    surface: "workspace:dispatch",
    opens: 1,
    durationMs: 4000
  });
});
