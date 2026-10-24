import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const text = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const json = (file: string) => JSON.parse(text(file));

test("release candidate keeps package metadata coherent while allowing explicit patch, minor, or major release notes", () => {
  const manifest = json("manifest.json");
  const lock = json("package-lock.json");
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(json("package.json").version, manifest.version);
  assert.equal(lock.version, manifest.version);
  assert.equal(lock.packages[""].version, manifest.version);
  assert.equal(json("versions.json")[manifest.version], manifest.minAppVersion);

  const [major, minor, patch] = manifest.version.split(".").map(Number);
  const nextPatch = `${major}.${minor}.${patch + 1}`;
  const nextMinor = `${major}.${minor + 1}.0`;
  const nextMajor = `${major + 1}.0.0`;
  const notesVersion = /^# Smart WorkSpace (\d+\.\d+\.\d+)\n/.exec(text("RELEASE_NOTES.md"))?.[1];
  assert.ok([manifest.version, nextPatch, nextMinor, nextMajor].includes(notesVersion ?? ""), `unexpected release notes version: ${notesVersion}`);
  assert.match(text("docs/USER_GUIDE.md"), new RegExp(`^# USER GUIDE — Smart WorkSpace ${manifest.version.replace(/\./g, "\\.")}\\n`));
});

test("0.20.5 preserves the Todo local-settle and deferred-refresh contract", () => {
  const main = text("src/main.ts");
  const todos = text("src/render/modules/todos.ts");
  const complete = main.slice(main.indexOf("async completeTodo("), main.indexOf("async openJourneyModal", main.indexOf("async completeTodo(")));
  const deferred = main.slice(main.indexOf("private scheduleTodayTodoSecondaryRefresh"), main.indexOf("private async performModuleRefresh", main.indexOf("private scheduleTodayTodoSecondaryRefresh")));

  assert.match(complete, /await setTodayTodoCompleted/);
  assert.match(complete, /invalidateCalendarData\(todo\.file\.path\)/);
  assert.match(complete, /scheduleTodayTodoSecondaryRefresh\(\)/);
  assert.doesNotMatch(complete, /refreshHomepageModules/);
  assert.match(deferred, /window\.setTimeout\([\s\S]*?, 0\)/);
  assert.doesNotMatch(deferred, /refreshHomepageModules|replaceWith|renderDispatchModule/);
  assert.match(todos, /todoTitle\.toggleClass\("smart-homepage-done", requested\)/);
  assert.match(todos, /onCompletionSettled\?\.\(row, todo, requested\)/);
  assert.match(todos, /catch \(error\) \{[\s\S]*checkbox\.checked = priorComplete;[\s\S]*onCompletionSettled\?\.\(row, todo, priorComplete\)/);
});

test("Calendar Inspector reads records directly without inline editing chrome", () => {
  const calendar = text("src/render/calendar.ts");
  assert.match(calendar, /const recordText = day\.recordRaw\.trim\(\)/);
  assert.match(calendar, /thought\.content\.join\("\\n"\)/);
  assert.doesNotMatch(calendar, /text: "编辑实录"/);
  assert.doesNotMatch(calendar, /text: "展开全文"/);
  assert.doesNotMatch(calendar, /updateWeekDiarySection\(day\.file!, "record"/);
  assert.doesNotMatch(calendar, /text: "查看 \/ 编辑"/);
});

test("0.20.7 keeps the unified Focus launcher, clean frame and aligned state envelopes", () => {
  const view = text("src/focus/desktop-view.ts");
  const float = text("src/focus/desktop-float.ts");
  assert.doesNotMatch(view, /今天想专注做什么/);
  assert.match(view, /id="subject"[^>]*aria-label="本次专注事项"/);
  assert.match(view, /id="overflow" role="menu"/);
  assert.match(float, /const launcher = \{ width: Math\.min\(650,.*height: Math\.min\(565,/);
  assert.match(float, /compact: \{ width: 300, height: 62 \}/);
  assert.match(float, /\{ width: 560, height: 224 \}/);
  assert.match(float, /\{ width: 500, height: 220 \}/);
  assert.match(view, /appearance:textfield/);
  assert.match(view, /className='value-box'/);
  assert.doesNotMatch(view, /border-radius:var\(--r-window\)|box-shadow:inset 0 0 0 1px var\(--line-strong\)/);
  assert.match(view, /subject-wrap input[^}]*text-align:center/);
  assert.match(view, /compact-subject[^}]*text-align:center/);
  assert.match(view, /fontCjk/);
  assert.match(view, /fontLatin/);
  assert.doesNotMatch(view, /id="details"/);
  assert.match(view, /window-action-divider/);
  assert.match(view, /\.icon-btn\.pin\[aria-pressed=true\][^}]*background:color-mix/);
});

test("0.20.9 archived release notes preserve the Settings taxonomy hotfix", () => {
  const notes = text("docs/releases/0.20.9.md");
  assert.match(notes, /^# Smart WorkSpace 0\.20\.9\n/);
  assert.match(notes, /Setting placement mismatch/);
  assert.match(notes, /reviewSplit/);
  assert.match(notes, /审议布局/);
  assert.match(notes, /专注中文字体/);
  assert.match(notes, /每个可见 setting section/);
});
