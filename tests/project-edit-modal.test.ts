import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { elements, find, obsidian } from "./modal-runtime.mjs";

const compiled = await build({
  entryPoints: [fileURLToPath(new URL("../src/actions/modals.ts", import.meta.url))],
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
  external: ["obsidian"],
  logLevel: "silent"
});
const library = { exports: {} as any };
new Function("require", "module", "exports", compiled.outputFiles[0].text)(
  (name: string) => { if (name === "obsidian") return obsidian; throw new Error(name); },
  library,
  library.exports
);
const { ProjectCoverEditorModal, ProjectCreateModal, PROJECT_COVER_TONES, PROJECT_ICON_CATEGORIES, filterProjectIconIds, projectCoverImageInFolder, DEFAULT_PROJECT_COVER_IMAGE_FOLDER } = library.exports;

const initial = {
  name: "减脂健腹计划",
  folder: "健康",
  type: "健康",
  nature: "普通项目",
  parent: "",
  startDate: "2026-09-01",
  dueDate: "2026-09-20",
  description: "更健康的自己。",
  coverKind: "preset",
  coverIcon: "activity",
  coverTone: "mint",
  coverPath: ""
};

test("real Project edit modal keeps only the compact semantic fields above More Settings", () => {
  let coverEditorOpened = false;
  const modal = new ProjectCreateModal({}, {
    types: ["健康"], natures: ["普通项目"], projects: [], folders: ["健康"]
  }, async () => {}, initial, undefined, () => { coverEditorOpened = true; });
  modal.onOpen();
  const body = find(modal.contentEl, (element: any) => String(element.className).includes("sws-project-edit-body"));
  const moreIndex = body.children.findIndex((element: any) => element.tagName === "details");
  assert.deepEqual(body.children.slice(0, moreIndex).map((element: any) => element.attrs.label), ["项目名称", "项目描述", "截止日期", "项目封面"]);
  const textarea = find(body, (element: any) => element.tagName === "textarea");
  assert.equal(textarea.rows, 2);
  const coverButton = body.children[3].children.find((element: any) => element.tagName === "button");
  assert.equal(coverButton.text, "编辑封面");
  void coverButton.fire("click");
  assert.equal(coverEditorOpened, true);
  assert.equal(body.children[moreIndex].open, undefined);
  const footer = find(modal.contentEl, (element: any) => String(element.className).includes("sws-project-edit-footer"));
  assert.deepEqual(footer.children.map((element: any) => element.text), ["取消", "保存项目"]);
});

test("Project create modal no longer exposes cover configuration", () => {
  const modal = new ProjectCreateModal({}, {
    types: ["健康"], natures: ["普通项目"], projects: [], folders: ["健康"]
  }, async () => {});
  modal.onOpen();
  const labels = elements(modal.contentEl).map((element: any) => element.attrs.label).filter(Boolean);
  assert.equal(labels.some((label: string) => /封面|图标|图片|色调/.test(label)), false);
});

test("unified Project cover editor provides icon/image sources and Chinese tone labels", async () => {
  let saved: any = null;
  const files = [
    { path: "示例素材/Smart WorkSpace/项目封面.png", basename: "项目封面" },
    { path: "Notes/说明.md", basename: "说明" }
  ];
  const app = { vault: { getFiles: () => files, adapter: { getResourcePath: (path: string) => `app://${path}` } } };
  const modal = new ProjectCoverEditorModal(app, { kind: "preset", icon: "activity", tone: "mint" }, async (cover: any) => { saved = cover; });
  modal.onOpen();
  assert.deepEqual(PROJECT_COVER_TONES.map((tone: any) => tone.label), ["无 / 中性灰", "紫", "靛蓝", "蓝", "天蓝", "青", "绿", "薄荷", "黄", "琥珀", "橙", "红", "玫红", "粉", "棕"]);
  assert.deepEqual(elements(modal.contentEl).filter((element: any) => element.tagName === "button" && ["图标", "库内图片"].includes(element.text)).map((element: any) => element.text), ["图标", "库内图片"]);
  assert.ok(elements(modal.contentEl).some((element: any) => element.attrs.icon === "activity"));
  const imageTab = find(modal.contentEl, (element: any) => element.tagName === "button" && element.text === "库内图片");
  await imageTab.fire("click");
  const imageButton = find(modal.contentEl, (element: any) => element.attrs["aria-label"] === "选择库内图片 示例素材/Smart WorkSpace/项目封面.png");
  assert.ok(find(imageButton, (element: any) => String(element.className).includes("sws-project-image-viewport")));
  await imageButton.fire("click");
  const save = find(modal.contentEl, (element: any) => element.tagName === "button" && element.text === "保存封面");
  assert.equal(save.disabled, false);
  await save.fire("click");
  assert.deepEqual(saved, { kind: "image", path: "示例素材/Smart WorkSpace/项目封面.png" });
});

test("Project cover picker uses DOM data keys for icon and tone clicks, then saves the preset", async () => {
  let saved: any = null;
  const app = { vault: { getFiles: () => [], adapter: { getResourcePath: (path: string) => path } } };
  const modal = new ProjectCoverEditorModal(app, { kind: "preset", icon: "activity", tone: "mint" }, async (cover: any) => { saved = cover; });
  modal.onOpen();
  const icon = find(modal.contentEl, (element: any) => element.getAttribute("data-icon-id") === "activity");
  const nextIcon = find(modal.contentEl, (element: any) => element.getAttribute("data-icon-id") === "book-open");
  const tone = find(modal.contentEl, (element: any) => element.getAttribute("data-tone-key") === "mint");
  const nextTone = find(modal.contentEl, (element: any) => element.getAttribute("data-tone-key") === "violet");
  assert.match(icon.className, /is-active/);
  assert.equal(icon.getAttribute("aria-pressed"), "true");
  assert.match(tone.className, /is-active/);
  assert.equal(tone.getAttribute("aria-pressed"), "true");

  // Native elements have no Obsidian-only attrs bag. Shadow the legacy test
  // convenience property so this click would expose the previous runtime bug.
  Object.defineProperty(nextIcon, "attrs", { value: undefined, configurable: true });
  await nextIcon.fire("click");
  assert.doesNotMatch(icon.className, /is-active/);
  assert.equal(icon.getAttribute("aria-pressed"), "false");
  assert.match(nextIcon.className, /is-active/);
  assert.equal(nextIcon.getAttribute("aria-pressed"), "true");

  Object.defineProperty(nextTone, "attrs", { value: undefined, configurable: true });
  await nextTone.fire("click");
  assert.doesNotMatch(tone.className, /is-active/);
  assert.equal(tone.getAttribute("aria-pressed"), "false");
  assert.match(nextTone.className, /is-active/);
  assert.equal(nextTone.getAttribute("aria-pressed"), "true");
  await find(modal.contentEl, (element: any) => element.tagName === "button" && element.text === "保存封面").fire("click");
  assert.deepEqual(saved, { kind: "preset", icon: "book-open", tone: "violet" });
});

test("Project cover picker uses DOM data keys for Vault image click and save", async () => {
  let saved: any = null;
  const files = [
    { path: "示例素材/Smart WorkSpace/甲.png", basename: "甲" },
    { path: "示例素材/Smart WorkSpace/乙.png", basename: "乙" }
  ];
  const app = { vault: { getFiles: () => files, adapter: { getResourcePath: (path: string) => `app://${path}` } } };
  const modal = new ProjectCoverEditorModal(app, { kind: "image", path: files[0].path }, async (cover: any) => { saved = cover; });
  modal.onOpen();
  const first = find(modal.contentEl, (element: any) => element.getAttribute("data-image-path") === files[0].path);
  const second = find(modal.contentEl, (element: any) => element.getAttribute("data-image-path") === files[1].path);
  assert.match(first.className, /is-active/);
  assert.equal(first.getAttribute("aria-pressed"), "true");
  Object.defineProperty(second, "attrs", { value: undefined, configurable: true });
  await second.fire("click");
  assert.doesNotMatch(first.className, /is-active/);
  assert.equal(first.getAttribute("aria-pressed"), "false");
  assert.match(second.className, /is-active/);
  assert.equal(second.getAttribute("aria-pressed"), "true");
  const save = find(modal.contentEl, (element: any) => element.tagName === "button" && element.text === "保存封面");
  assert.equal(save.disabled, false);
  await save.fire("click");
  assert.deepEqual(saved, { kind: "image", path: files[1].path });
});

test("Project cover image picker is restricted to the configured folder and descendants", () => {
  assert.equal(DEFAULT_PROJECT_COVER_IMAGE_FOLDER, "示例素材/Smart WorkSpace");
  assert.equal(projectCoverImageInFolder("示例素材/Smart WorkSpace/封面.png", DEFAULT_PROJECT_COVER_IMAGE_FOLDER), true);
  assert.equal(projectCoverImageInFolder("示例素材/Smart WorkSpace/子目录/封面.jpg", DEFAULT_PROJECT_COVER_IMAGE_FOLDER), true);
  assert.equal(projectCoverImageInFolder("示例素材/Smart WorkSpace 备份/封面.png", DEFAULT_PROJECT_COVER_IMAGE_FOLDER), false);
  assert.equal(projectCoverImageInFolder("Assets/封面.png", DEFAULT_PROJECT_COVER_IMAGE_FOLDER), false);
});

test("Project cover selection patches existing tiles without rebuilding the image browser", async () => {
  let scans = 0;
  const files = [
    { path: "示例素材/Smart WorkSpace/横图.png", basename: "横图" },
    { path: "示例素材/Smart WorkSpace/竖图.png", basename: "竖图" }
  ];
  const app = { vault: { getFiles: () => { scans++; return files; }, adapter: { getResourcePath: (path: string) => `app://${path}` } } };
  const modal = new ProjectCoverEditorModal(app, { kind: "preset", icon: "activity", tone: "mint" }, async () => {});
  modal.onOpen();
  const imageTab = find(modal.contentEl, (element: any) => element.tagName === "button" && element.text === "库内图片");
  await imageTab.fire("click");
  const browser = find(modal.contentEl, (element: any) => String(element.className).includes("sws-project-image-browser"));
  const search = find(modal.contentEl, (element: any) => element.attrs.placeholder === "搜索库内图片…");
  const firstTile = find(browser, (element: any) => element.attrs.title === files[0].path);
  const secondTile = find(browser, (element: any) => element.attrs.title === files[1].path);
  await secondTile.fire("click");
  assert.equal(find(modal.contentEl, (element: any) => String(element.className).includes("sws-project-image-browser")), browser);
  assert.equal(find(browser, (element: any) => element.attrs.title === files[0].path), firstTile);
  assert.equal(find(browser, (element: any) => element.attrs.title === files[1].path), secondTile);
  assert.equal(firstTile.attrs["aria-pressed"], "false");
  assert.equal(secondTile.attrs["aria-pressed"], "true");
  assert.equal(scans, 1);
  search.value = "横图";
  await search.fire("input");
  const iconTab = find(modal.contentEl, (element: any) => element.tagName === "button" && element.text === "图标");
  await iconTab.fire("click");
  const imageTabAgain = find(modal.contentEl, (element: any) => element.tagName === "button" && element.text === "库内图片");
  await imageTabAgain.fire("click");
  assert.equal(find(modal.contentEl, (element: any) => element.attrs.placeholder === "搜索库内图片…").value, "横图");
});

test("Project icon browser defaults to a compact common set and supports category plus Chinese search", async () => {
  const ids = ["activity", "arrow-left", "book-open", "camera", "folder-kanban", "rocket", "unplug-zap"];
  assert.deepEqual(PROJECT_ICON_CATEGORIES.map((category: any) => category.label), [
    "常用", "项目 / 工作", "文档 / 知识", "数据 / 图表", "时间 / 日历", "人物 / 沟通", "健康 / 生活",
    "创意 / 媒体", "科技 / 工具", "自然 / 出行", "状态 / 符号", "方向 / 布局", "其他", "全部"
  ]);
  assert.deepEqual(filterProjectIconIds(ids, "common", ""), ["activity", "book-open", "folder-kanban", "rocket"]);
  assert.deepEqual(filterProjectIconIds(ids, "all", "数据"), ["activity"]);
  assert.deepEqual(filterProjectIconIds(ids, "common", "图片"), ["camera"]);
  assert.deepEqual(filterProjectIconIds(ids, "layout", ""), ["arrow-left"]);
  assert.deepEqual(filterProjectIconIds(ids, "other", ""), ["unplug-zap"]);

  const app = { vault: { getFiles: () => [], adapter: { getResourcePath: (path: string) => path } } };
  const modal = new ProjectCoverEditorModal(app, { kind: "preset", icon: "activity", tone: "slate" }, async () => {});
  modal.onOpen();
  const categoryButtons = elements(modal.contentEl).filter((element: any) => PROJECT_ICON_CATEGORIES.some((category: any) => category.label === element.text));
  assert.equal(categoryButtons.length, PROJECT_ICON_CATEGORIES.length);
  assert.equal(find(modal.contentEl, (element: any) => element.text === "常用").attrs["aria-pressed"], "true");
  assert.equal(elements(modal.contentEl).some((element: any) => element.text === "加载更多"), false);

  const documents = find(modal.contentEl, (element: any) => element.text === "文档 / 知识");
  await documents.fire("click");
  assert.ok(elements(modal.contentEl).some((element: any) => element.attrs.icon === "book-open"));
  assert.equal(elements(modal.contentEl).some((element: any) => element.attrs.icon === "activity"), false);

  const search = find(modal.contentEl, (element: any) => element.attrs.placeholder === "搜索图标或输入中文分类…");
  search.value = "数据";
  await search.fire("input");
  assert.ok(elements(modal.contentEl).some((element: any) => element.attrs.icon === "activity"));
  assert.equal(elements(modal.contentEl).some((element: any) => element.attrs.icon === "book-open"), false);
});

test("Project cover editor uses one outer scroll container instead of nested icon and modal scrollbars", async () => {
  const styles = await (await import("node:fs/promises")).readFile(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(styles, /\.sws-project-cover-editor-modal \.modal-content[^}]*overflow-y:\s*auto/);
  const browserRule = styles.match(/\.sws-project-icon-browser,\s*\.sws-project-image-browser\s*\{[^}]*\}/)?.[0] ?? "";
  assert.match(browserRule, /overflow:\s*visible/);
  assert.doesNotMatch(browserRule, /overflow-y:\s*auto/);
  assert.match(styles, /\.sws-project-image-grid img[^}]*object-fit:\s*contain/);
  assert.match(styles, /\.sws-project-image-viewport[^}]*aspect-ratio:\s*4\s*\/\s*3/);
  assert.match(styles, /\.sws-project-image-grid img[^}]*max-width:\s*100%[^}]*max-height:\s*100%[^}]*object-fit:\s*contain/);
  assert.match(styles, /\.sws-project-image-grid button[^}]*overflow:\s*visible/);
  assert.match(styles, /\.sws-project-image-grid button[^}]*height:\s*auto[^}]*min-height:\s*0/);
});
