import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { obsidian } from "./modal-runtime.mjs";
import { DEFAULT_FOCUS_PLAN } from "../src/focus/types.ts";

const bundle = await build({ entryPoints: [fileURLToPath(new URL("../src/focus/coordinator.ts", import.meta.url))], bundle: true, write: false, format: "cjs", platform: "node", external: ["obsidian"], logLevel: "silent" });
const library = { exports: {} as any };
const require = createRequire(import.meta.url);
new Function("require", "module", "exports", bundle.outputFiles[0].text)((name: string) => name === "obsidian" ? obsidian : require(name), library, library.exports);

const stableToday = new Date();
stableToday.setHours(12, 0, 0, 0);
const now = stableToday.getTime();
const desktopSource = readFileSync(new URL("../src/focus/desktop-checkpoint.ts", import.meta.url), "utf8");
const fallbackSource = readFileSync(new URL("../src/actions/focus-checkpoint.ts", import.meta.url), "utf8");

const session = { schemaVersion: 1, id: "saved", startedAt: now - 3000000, endedAt: now, status: "completed", subject: "验证", source: { kind: "free" }, plan: DEFAULT_FOCUS_PLAN, segments: [{ kind: "focus", startedAt: now - 3000000, endedAt: now, actualSeconds: 3000, plannedSeconds: 3000, pauses: [] }], effectiveFocusSeconds: 3000, breakSeconds: 0, pausedSeconds: 0, pauseCount: 0, note: "", journal: { startLogged: true, endLogged: true } };

test("closure textareas auto-grow, final settlement opens directly, and Focus fonts propagate", () => {
  assert.match(desktopSource, /resize:none/);
  assert.match(desktopSource, /scrollHeight/);
  assert.match(desktopSource, /settling=payload\.kind==='ended'/);
  assert.match(desktopSource, /--focus-font-display/);
  assert.match(desktopSource, /--focus-font-cjk/);
  assert.match(desktopSource, /--focus-font-latin/);
  assert.doesNotMatch(desktopSource, />整理本次专注</);
  assert.doesNotMatch(desktopSource, />返回收据</);
  assert.match(fallbackSource, /bindAutoGrow/);
  assert.match(fallbackSource, /本次做到（可选）/);
  assert.match(fallbackSource, /下一步（可选）/);
});

for (const fails of [false, true]) {
  test(`native ended loading resolves to ${fails ? "nonblocking fallback" : "actual facts"}`, async () => {
    const coordinator = new library.exports.FocusCoordinator({ app: { vault: { adapter: {} } }, settings: () => ({}) });
    const projections: any[] = [];
    let action: any;
    coordinator.checkpointWindow.open = async (view: any, choose: any) => { projections.push(view); action = choose; return true; };
    coordinator.checkpointWindow.hasPending = () => true;
    coordinator.checkpointWindow.update = async (view: any) => { projections.push(view); };
    coordinator.store.history = async () => { if (fails) throw new Error("read failed"); return [session]; };
    await coordinator.showSettlement(session);
    assert.equal(projections[0].loading, true);
    assert.equal(typeof action, "function", "closure is available while totals load");
    const final = projections.at(-1);
    assert.equal(final.loading, false);
    assert.equal(final.totalsUnavailable, fails);
    if (!fails) { assert.equal(final.today, 3000); assert.equal(final.journalPending, false); }
    assert.equal(coordinator.controller.active, null, "projection cannot create another runtime session");
    coordinator.dispose();
  });
}
