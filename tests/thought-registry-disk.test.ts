import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { resolve, join } from "node:path";
import { type DataAdapter } from "obsidian";
import { ThoughtRegistry } from "../src/thoughts/registry.ts";

test("registry persists on the Windows filesystem and a fresh process reads identical identity, resident and window metadata", async () => {
  const root = resolve(".qa-artifacts/thought-registry-disk", crypto.randomUUID()); await mkdir(root, { recursive: true });
  const adapter = {
    exists: async (path: string) => { try { await readFile(join(root, path)); return true; } catch { try { const fs = await import("node:fs/promises"); return (await fs.stat(join(root, path))).isDirectory(); } catch { return false; } } },
    mkdir: async (path: string) => { await mkdir(join(root, path), { recursive: true }); },
    read: (path: string) => readFile(join(root, path), "utf8"),
    write: (path: string, text: string) => writeFile(join(root, path), text),
    rename: (from: string, to: string) => rename(join(root, from), join(root, to)),
    remove: (path: string) => rm(join(root, path))
  } as unknown as DataAdapter;
  const registry = new ThoughtRegistry(adapter, "real-disk-machine");
  registry.records = [{ thoughtId: crypto.randomUUID(), path: "知行纪实本末/临时稿/2026-10-08 思论-磁盘.md", title: "磁盘", alwaysOnTop: true, resident: true, lastOpenedAt: 1791391600000, missing: false,
    bounds: { x: -640, y: 30, width: 620, height: 450 }, monitor: { id: "left", scaleFactor: 1.5, workArea: { x: -1200, y: 0, width: 1200, height: 800 } } }];
  await registry.persist(); registry.records[0].title = "再次写入"; await registry.persist();
  const probe = spawnSync(process.execPath, ["-e", "process.stdout.write(require('fs').readFileSync(process.argv[1],'utf8'))", join(root, registry.path)], { encoding: "utf8" });
  assert.equal(probe.status, 0, probe.stderr); assert.deepEqual(JSON.parse(probe.stdout).records, registry.records);
  const reload = new ThoughtRegistry(adapter, "real-disk-machine"); await reload.load(); assert.deepEqual(reload.records, registry.records);
});
