import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  PROJECT_PROGRESS_SNAPSHOT_PATH,
  observeProjectProgress,
  readProjectProgressSnapshotStore
} from "../src/data/project-progress-snapshots.ts";
import { projectProgressDeltaPresentation } from "../src/render/projects.ts";

class FakeAdapter {
  files = new Map<string, string>();
  folders = new Set<string>();
  writes = 0;

  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || this.folders.has(path);
  }

  async mkdir(path: string): Promise<void> {
    this.folders.add(path);
  }

  async read(path: string): Promise<string> {
    const value = this.files.get(path);
    if (value === undefined) throw new Error("missing");
    return value;
  }

  async write(path: string, content: string): Promise<void> {
    this.writes += 1;
    this.files.set(path, content);
  }
}

test("项目进度日快照用昨日最后值计算真实总进度日差", async () => {
  const adapter = new FakeAdapter();
  const first = await observeProjectProgress(adapter as never, "2026-09-18", [
    { projectId: "project-a", value: 35 }
  ]);
  assert.equal(first.get("project-a"), null);

  await observeProjectProgress(adapter as never, "2026-09-18", [
    { projectId: "project-a", value: 41 }
  ]);
  const store = await readProjectProgressSnapshotStore(adapter as never);
  assert.deepEqual(store.projects[0]?.points, [{ date: "2026-09-18", value: 41 }]);

  const next = await observeProjectProgress(adapter as never, "2026-09-19", [
    { projectId: "project-a", value: 46.5 }
  ]);
  assert.equal(next.get("project-a"), 5.5);
});

test("没有精确昨日快照时不伪造较昨日变化", async () => {
  const adapter = new FakeAdapter();
  await observeProjectProgress(adapter as never, "2026-09-17", [
    { projectId: "project-a", value: 30 }
  ]);
  const result = await observeProjectProgress(adapter as never, "2026-09-19", [
    { projectId: "project-a", value: 40 }
  ]);
  assert.equal(result.get("project-a"), null);
});

test("同日总进度没有变化时不重复写盘", async () => {
  const adapter = new FakeAdapter();
  await observeProjectProgress(adapter as never, "2026-09-18", [
    { projectId: "project-a", value: 35 }
  ]);
  const writes = adapter.writes;
  await observeProjectProgress(adapter as never, "2026-09-18", [
    { projectId: "project-a", value: 35 }
  ]);
  assert.equal(adapter.writes, writes);
  assert.ok(adapter.files.has(PROJECT_PROGRESS_SNAPSHOT_PATH));
});

test("日变化只显示数字百分比，增长绿、减少红、零变化隐藏", () => {
  assert.deepEqual(projectProgressDeltaPresentation(5), {
    text: "+5%",
    className: "is-up",
    title: "较昨日增长 5 个百分点"
  });
  assert.deepEqual(projectProgressDeltaPresentation(-2.4), {
    text: "−2.4%",
    className: "is-down",
    title: "较昨日减少 2.4 个百分点"
  });
  assert.equal(projectProgressDeltaPresentation(0), null);
  assert.equal(projectProgressDeltaPresentation(0.04), null);
});

test("项目卡把日变化紧邻总进度值，CSS 使用语义绿红而不增加说明文字", () => {
  const render = readFileSync(new URL("../src/render/projects.ts", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(render, /sws-project-card-progress-value/);
  assert.match(render, /sws-project-card-progress-delta/);
  assert.match(render, /projectProgressDeltaPresentation\(project\.progressDeltaFromYesterday\)/);
  assert.match(styles, /\.sws-project-card-progress-delta\.is-up\s*\{[^}]*var\(--color-green/);
  assert.match(styles, /\.sws-project-card-progress-delta\.is-down\s*\{[^}]*var\(--color-red/);
});
