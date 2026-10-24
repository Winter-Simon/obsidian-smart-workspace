import test from "node:test";
import assert from "node:assert/strict";
import { classifyBrandingAspect, isBrandingImagePath, resolveBrandingVaultPath } from "../src/data/branding.ts";
import { readFileSync } from "node:fs";
import { DEFAULT_SETTINGS, migrateSettingsData } from "../src/settings/model.ts";
import { applyBrandingOrientation } from "../src/render/branding-image.ts";

test("个性标识按真实宽高比分类", () => {
  assert.equal(classifyBrandingAspect(1600, 400), "landscape");
  assert.equal(classifyBrandingAspect(2400, 300), "landscape");
  assert.equal(classifyBrandingAspect(800, 800), "square");
  assert.equal(classifyBrandingAspect(500, 1000), "portrait");
});

test("个性标识图片只接受 Vault 常见图片扩展名", () => {
  assert.equal(isBrandingImagePath("附件/题字.png"), true);
  assert.equal(isBrandingImagePath("附件/logo.SVG"), true);
  assert.equal(isBrandingImagePath("C:/Users/a.txt"), false);
  assert.equal(isBrandingImagePath("https://example.com/logo.png"), false);
  assert.equal(isBrandingImagePath("附件/../logo.png"), false);
});

test("个性标识模式只选择有效的库内路径，失效时由渲染层使用默认印章", () => {
  const available = new Set(["附件/横幅.png", "附件/方印.png", "附件/竖幅.png"]);
  const exists = (path: string) => available.has(path);
  assert.equal(resolveBrandingVaultPath("custom", "附件/横幅.png", "附件/默认.png", exists), "附件/横幅.png");
  assert.equal(resolveBrandingVaultPath("custom", "附件/失效.png", "附件/默认.png", exists), null);
  assert.equal(resolveBrandingVaultPath("default", "附件/横幅.png", "附件/方印.png", exists), "附件/方印.png");
  assert.equal(resolveBrandingVaultPath("hidden", "附件/横幅.png", "附件/方印.png", exists), null);
});

test("应用壳把个人工作区 + Smart WorkSpace 放在主 Header，固定 Rail 不承担品牌", () => {
  const header = readFileSync(new URL("../src/render/header.ts", import.meta.url), "utf8");
  const loader = readFileSync(new URL("../src/render/branding-image.ts", import.meta.url), "utf8");
  const settings = readFileSync(new URL("../src/settings/tab.ts", import.meta.url), "utf8");
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(loader, /naturalWidth[\s\S]*naturalHeight/);
  assert.match(header, /patchHeaderBranding/);
  assert.match(loader, /smartBrandingGeneration/);
  assert.match(loader, /clearBrandingOrientation/);
  assert.doesNotMatch(header, /branding-image is-square/);
  assert.match(header, /sws-app-wordmark-eyebrow/);
  assert.match(header, /个人工作区/);
  assert.match(header, /sws-app-wordmark-name/);
  assert.doesNotMatch(header, /sws-app-chrome/);
  assert.doesNotMatch(header, /sws-workspace-rail-brand/);
  assert.match(header, /renderHomepageBranding/);
  assert.match(header, /smart-homepage-branding-image/);
  assert.match(main, /homepageBrandingResourcePath\(\): string \| null/);
  assert.match(main, /this\.settings\.brandingMode !== "custom"/);
  assert.doesNotMatch(header, /sws-masthead-date|Intl\.DateTimeFormat/);
  assert.doesNotMatch(header, /function renderBranding|renderCloseStatus/);
  assert.doesNotMatch(settings, /addBrandingSettings|previewBranding/);
  assert.match(main, /refreshHeaderBranding[\s\S]*brandingResourceVersion\+\+/);
  assert.doesNotMatch(main.match(/async refreshHeaderBranding[\s\S]*?\n  }/)?.[0] ?? "", /refreshHomepage/);
  assert.match(styles, /object-fit:\s*contain/);
  assert.match(styles, /\.sws-homepage-inline-brand/);
  assert.match(styles, /\.smart-workspace-nav[\s\S]*border-bottom:\s*1px solid/);
  assert.match(styles, /gap:\s*clamp\(1rem, 2\.6vw, 3\.2rem\)/);
  assert.doesNotMatch(styles, /\.smart-homepage-seal\s*\{[^}]*width:\s*66px/s);
  assert.match(styles, /container-type:\s*inline-size/);
  assert.match(styles, /container:\s*smart-homepage-page\s*\/\s*inline-size/);
  assert.match(styles, /@container smart-homepage-page \(max-width:\s*620px\)[\s\S]*max-width:\s*min\(160px, 70cqw\)/);
  for (const orientation of ["landscape", "square", "portrait"]) {
    const rule = styles.match(new RegExp(`\\.smart-homepage-branding-image\\.sws-brand-image--${orientation}\\s*\\{[^}]*\\}`))?.[0] ?? "";
    assert.match(rule, /width:\s*auto/);
    assert.match(rule, /height:\s*auto/);
    assert.match(rule, /max-width:/);
    assert.match(rule, /max-height:/);
  }
  assert.doesNotMatch(styles, /\.smart-homepage-branding-image\.sws-brand-image--(?:landscape|square|portrait)\s*\{[^}]*(?:^|[;{])\s*(?:width|height):\s*(?:44|46|52|64)px/s);
});

test("旧设置迁移后保持默认印章，自定义路径仍只保存 Vault 相对路径", () => {
  const migrated = migrateSettingsData({ schemaVersion: 6, sealImagePath: DEFAULT_SETTINGS.sealImagePath });
  assert.equal(migrated.brandingMode, undefined);
  assert.equal(DEFAULT_SETTINGS.brandingMode, "default");
  assert.equal(DEFAULT_SETTINGS.brandingImagePath, "");
  assert.equal(isBrandingImagePath("附件/工作台/实事求是.png"), true);
  assert.equal(isBrandingImagePath("D:/附件/实事求是.png"), false);
});

test("连续更换横图、方图和竖图不会残留上一张图片的方向 class", () => {
  const containerClasses = new Set<string>();
  const imageClasses = new Set<string>();
  const classList = (classes: Set<string>) => ({
    add: (...values: string[]) => values.forEach((value) => classes.add(value)),
    remove: (...values: string[]) => values.forEach((value) => classes.delete(value))
  });
  const container = { classList: classList(containerClasses) } as unknown as HTMLElement;
  const image = { classList: classList(imageClasses) } as unknown as HTMLImageElement;

  applyBrandingOrientation(container, image, 1600, 400);
  applyBrandingOrientation(container, image, 800, 800);
  applyBrandingOrientation(container, image, 500, 1000);

  assert.deepEqual([...containerClasses], ["is-portrait"]);
  assert.deepEqual([...imageClasses], ["sws-brand-image--portrait"]);
});
