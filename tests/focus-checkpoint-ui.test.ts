import { createRequire } from "node:module";
import { DEFAULT_FOCUS_PLAN } from "../src/focus/types.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { Element, elements, find, obsidian } from "./modal-runtime.mjs";

const compiled = await build({ entryPoints: [fileURLToPath(new URL("../src/actions/focus-checkpoint.ts", import.meta.url))], bundle: true, write: false, format: "cjs", platform: "node", external: ["obsidian"], logLevel: "silent" });
const library = { exports: {} as any };
new Function("require", "module", "exports", compiled.outputFiles[0].text)((name: string) => { if (name === "obsidian") return obsidian; throw new Error(name); }, library, library.exports);
(Element.prototype as any).querySelectorAll = function(selector: string) { return elements(this).filter((el: any) => el.tagName === selector); };
const { FocusCheckpointModal } = library.exports;
const view = { round: 2, subject: "下一行动", context: "项目 · 物理", seconds: 1500, today: 3000, week: 6000, mainline: 1500, breakMinutes: 5, autoBreak: false };

test("classic target reached owns a native detached decision surface before fallback", () => {
  const desktop = readFileSync(new URL("../src/focus/desktop-checkpoint.ts", import.meta.url), "utf8");
  const coordinator = readFileSync(new URL("../src/focus/coordinator.ts", import.meta.url), "utf8");
  assert.match(desktop, /kind: "target" \| "round" \| "ended"/);
  assert.match(desktop, /id="target-actions"[\s\S]*继续计时[\s\S]*结束专注/);
  assert.match(desktop, /view\.kind==='target'\?'目标已到 · 仍在计时'/);
  assert.match(coordinator, /event === "focus-target"\) void this\.openTargetReached\(\)/);
  assert.match(desktop, /check-path/);
  assert.match(desktop, /completion-pop/);
  assert.match(desktop, /fact-reveal/);
  assert.match(desktop, /prefers-reduced-motion:reduce/);
  assert.match(desktop, /sourceIcon\(view\.source\)/);
  assert.match(desktop, /lastMotionKey/);
  assert.match(desktop, /lastViewKey/);
  assert.match(desktop, /settling=payload\.kind==='ended'/);
  assert.match(desktop, /\$\('settlement'\)\.hidden=view\.kind!=='ended'/);
  assert.match(desktop, /--focus-font-cjk/);
  assert.match(desktop, /--focus-font-latin/);
  assert.match(desktop, /setContentSize\?\.\(width, height\)/);
  assert.match(coordinator, /key: `target:\$\{active\.session\.id\}`/);
  assert.match(coordinator, /key: `ended:\$\{session\.id\}`/);
  const target = coordinator.slice(coordinator.indexOf("private async openTargetReached"), coordinator.indexOf("private async showSettlement"));
  const nativeAttempt = target.indexOf("if (await this.checkpointWindow.open(view, action))");
  const fallbackFloat = target.indexOf("const shown = await this.desktopFloat?.show()", nativeAttempt);
  assert.ok(nativeAttempt >= 0);
  assert.ok(fallbackFloat > nativeAttempt, "desktop float is fallback after the native decision surface");
});

test("Slice B: global surface renders facts and optional output, primary action submits once", async () => {
  const submitted: any[] = [];
  const modal = new FocusCheckpointModal({}, view, async (...args: any[]) => submitted.push(args), () => {});
  modal.open();
  const text = elements(modal.contentEl).map((e: any) => e.text).join(" ");
  for (const content of ["第 2 轮完成", "25 min", "今日累计", "本周累计", "主线今日", "本轮产出（可选）"]) assert.ok(text.includes(content));
  find(modal.contentEl, (e: any) => e.tagName === "textarea").value = "推导完成";
  const start = find(modal.contentEl, (e: any) => e.tagName === "button" && e.text === "开始休息 5 min");
  await Promise.all([start.fire("click"), start.fire("click")]);
  assert.deepEqual(submitted, [["break", "推导完成"]]);
  assert.equal(modal.closed, true);
});

test("Slice B: failed action stays visible with output intact; auto next never silently restarts work", async () => {
  const modal = new FocusCheckpointModal({}, { ...view, loading: true }, async () => { throw new Error("保存失败"); }, () => {});
  modal.open();
  const note = find(modal.contentEl, (e: any) => e.tagName === "textarea"); note.value = "保留产出";
  modal.updateTotals(60, 120, null);
  await find(modal.contentEl, (e: any) => e.text === "继续专注").fire("click");
  assert.equal(modal.closed, undefined);
  assert.equal(note.value, "保留产出");
  assert.ok(elements(modal.contentEl).some((e: any) => e.text === "保存失败"));
  modal.syncPhase("focus");
  assert.equal(find(modal.contentEl, (e: any) => e.text === "下一轮已开始").disabled, true);
  assert.equal(note.value, "保留产出");
});

test("fallback final settlement opens closure immediately and saving completes", async () => {
  const finalView = { ...view, kind: "ended", source: { kind: "project", projectId: "p", projectNameSnapshot: "密集序列验收" }, loading: false, fontDisplay: "Display Test", fontCjk: "CJK Test", fontLatin: "Latin Test" };
  let saved: any = null;
  const modal = new FocusCheckpointModal({}, finalView, async () => {}, () => {}, async (settlement: any) => { saved = settlement; });
  modal.open();
  const closure = find(modal.contentEl, (e: any) => e.className === "sws-focus-closure");
  assert.notEqual(closure.hidden, true);
  const inputs = elements(closure).filter((e: any) => e.tagName === "textarea");
  inputs[0].value = "完成 marker 层级验收";
  inputs[1].value = "检查下一批样本";
  await find(closure, (e: any) => e.tagName === "button" && e.text === "保存并完成").fire("click");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(modal.closed, true);
  assert.deepEqual(saved, { done: "完成 marker 层级验收", nextStep: "检查下一批样本", completeTodo: false });
});

test("Slice B: Coordinator shows one global checkpoint per round on every route without Notice", async () => {
  const bundle = await build({ entryPoints: [fileURLToPath(new URL("../src/focus/coordinator.ts", import.meta.url))], bundle: true, write: false, format: "cjs", platform: "node", external: ["obsidian"], logLevel: "silent" });
  const module = { exports: {} as any };
  const notices: string[] = [];
  const adapter = { files: new Map<string, string>(), folders: new Set<string>(),
    async exists(p: string) { return this.files.has(p) || this.folders.has(p); },
    async read(p: string) { return this.files.get(p)!; },
    async write(p: string, value: string) { this.files.set(p, value); },
    async mkdir(p: string) { this.folders.add(p); },
    async list(p: string) { return { files: [...this.files.keys()].filter(f => f.startsWith(p + "/")), folders: [] }; }
  };
  const require = createRequire(import.meta.url);
  new Function("require", "module", "exports", bundle.outputFiles[0].text)((name: string) => name === "obsidian" ? { ...obsidian, Notice: class { constructor(value: string) { notices.push(value); } } } : require(name), module, module.exports);
  const previousWindow = (globalThis as any).window;
  (globalThis as any).window = { setInterval: () => 1, clearInterval: () => {}, focus: () => {} };
  const status = new Element(); (status as any).setAttribute = status.setAttr;
  const settings = { focusFloatEnabled: false, focusDefaultMode: "pomodoro", focusPomodoroMinutes: 1, focusShortBreakMinutes: 1, focusLongBreakMinutes: 2, focusLongBreakEvery: 2 };
  let ticks = 0;
  const coordinator = new module.exports.FocusCoordinator({ app: { vault: { adapter } }, settings: () => settings, saveSettings: async () => {}, addStatusBarItem: () => status, registerInterval: () => {}, openGenericLauncher: () => {}, openLauncher: () => {}, resolveEndSourcePatch: async () => ({}), openContext: () => {}, trace: () => {}, onHistory: () => {}, onTick: () => ticks++, mainline: async () => null });
  coordinator.journal.migrateLegacy = async () => {};
  coordinator.journal.project = async (s: any) => ({ startLogged: true, endLogged: s.endedAt !== null });
  coordinator.journal.remove = async () => {};
  let now = new Date(2026, 8, 27, 10).getTime();
  coordinator.controller.now = () => now;
  try {
    await coordinator.initialize();
    for (const route of ["Today", "Project", "Calendar", "Statistics"]) {
      await coordinator.controller.start(route, { kind: "free" }, { ...DEFAULT_FOCUS_PLAN, mode: "pomodoro", focusMinutes: 1 });
      now += 60_000;
      await coordinator.controller.heartbeat();
      await new Promise(resolve => setImmediate(resolve));
      const modal = coordinator.checkpointModal;
      assert.ok(modal, route + " must have a checkpoint with the desktop float disabled");
      assert.ok(elements(modal.contentEl).some((e: any) => e.text === route));
      await coordinator.controller.heartbeat();
      assert.equal(coordinator.checkpointModal, modal, "ordinary ticks must not open duplicate checkpoints");
      await coordinator.controller.end(true);
      // The test DOM's close method does not call the lifecycle hook.
      modal.onClose();
    }
    await coordinator.start("最终结算", { kind: "project", projectId: "p", projectNameSnapshot: "物理" }, { ...DEFAULT_FOCUS_PLAN, mode: "pomodoro", focusMinutes: 1 });
    now += 60_000;
    await coordinator.controller.heartbeat();
    await new Promise(resolve => setImmediate(resolve));
    const round = coordinator.checkpointModal;
    find(round.contentEl, (e: any) => e.tagName === "textarea").value = "推导结束，下一步验证";
    await find(round.contentEl, (e: any) => e.tagName === "button" && e.text === "结束").fire("click");
    assert.equal(coordinator.checkpointModal, round, "end reuses the same completion surface");
    assert.equal(round.isFinal, true);
    assert.equal(coordinator.controller.active, null);
    const finalText = elements(round.contentEl).map((e: any) => e.text).join(" ");
    for (const content of ["本次专注已保存", "1 min", "完成 1 轮", "推导结束，下一步验证", "实录已同步"]) assert.ok(finalText.includes(content), content);
    const closure = find(round.contentEl, (e: any) => e.className === "sws-focus-closure");
    assert.notEqual(closure.hidden, true, "ended opens directly into optional settlement fields");
    const done = find(closure, (e: any) => e.tagName === "textarea");
    done.value = "保留结算草稿";
    round.updateTotals(120, 300, null);
    assert.equal(done.value, "保留结算草稿");
    assert.equal(elements(round.contentEl).some((e: any) => e.text === "整理本次专注"), false);
    assert.equal(elements(round.contentEl).some((e: any) => e.text === "返回收据"), false);
    round.onClose();

    await coordinator.start("不足一分钟", { kind: "free" }, DEFAULT_FOCUS_PLAN);
    now += 15_000;
    await coordinator.end();
    assert.equal(coordinator.checkpointModal, null, "discarded short sessions must not claim saved completion");

    await coordinator.start("自动休息", { kind: "free" }, { ...DEFAULT_FOCUS_PLAN, mode: "pomodoro", focusMinutes: 1, autoStartBreak: true });
    now += 60_000;
    await coordinator.controller.heartbeat();
    await new Promise(resolve => setImmediate(resolve));
    const dismissed = coordinator.checkpointModal;
    dismissed.onClose();
    assert.equal(coordinator.reopenPendingCheckpoint(), true, "Esc during auto break keeps a pending round reachable");
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(coordinator.checkpointModal && coordinator.checkpointModal !== dismissed);
    await coordinator.end();
    assert.deepEqual(notices, []);
    assert.ok(ticks > 4);
  } finally { coordinator.dispose(); (globalThis as any).window = previousWindow; }
});
