import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import {
  bumpVersion,
  deployPlugin,
  packagePlugin,
  releaseNotesMarkdown,
  resolveDeployTarget,
  storedZipEntryNames,
  synchronizeVersionFiles,
  verifyPackagedRelease
} from "../scripts/release-utils.mjs";

async function writeFixture(root: string) {
  await mkdir(join(root, "assets", "nested"), { recursive: true });
  await writeFile(join(root, "main.js"), "new-main");
  await writeFile(join(root, "manifest.json"), JSON.stringify({ id: "smart-workspace", version: "1.2.3" }));
  await writeFile(join(root, "styles.css"), "new-styles");
  await writeFile(join(root, "RELEASE_NOTES.md"), releaseNotesMarkdown("1.2.3", "2026-09-02", ["修复项目布局", "增强周末表面"]));
  await writeFile(join(root, "assets", "obsidian.png"), "obsidian");
  await writeFile(join(root, "assets", "obsidian.svg"), "<svg></svg>");
  await writeFile(join(root, "assets", "seal.png"), "seal");
  await writeFile(join(root, "assets", "nested", "icon.ico"), "icon");
  for (const directory of ["src", "tests", "docs", "node_modules"]) {
    await mkdir(join(root, directory), { recursive: true });
    await writeFile(join(root, directory, "forbidden.txt"), directory);
  }
  await writeFile(join(root, "data.json"), "source-data");
}

async function listFiles(root: string, current = root): Promise<string[]> {
  const output: string[] = [];
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const path = join(current, entry.name);
    if (entry.isDirectory()) output.push(...await listFiles(root, path));
    else output.push(path.slice(root.length + 1).replaceAll("\\", "/"));
  }
  return output.sort();
}

function storedZipFiles(zip: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  for (let offset = 0; offset <= zip.length - 30;) {
    if (zip.readUInt32LE(offset) !== 0x04034b50) break;
    const size = zip.readUInt32LE(offset + 18);
    const nameLength = zip.readUInt16LE(offset + 26);
    const extraLength = zip.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength + extraLength;
    const name = zip.subarray(nameStart, nameStart + nameLength).toString("utf8");
    files.set(name, zip.subarray(dataStart, dataStart + size));
    offset = dataStart + size;
  }
  return files;
}

test("package 只生成 Obsidian 运行文件并使用 manifest 版本命名 ZIP", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "sws-package-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await writeFixture(root);

  const result = await packagePlugin(root);
  const historical = join(root, "dist", "releases", "smart-workspace-1.2.2.zip");
  await mkdir(join(root, "dist", "releases"), { recursive: true });
  await writeFile(historical, "historical-release");
  const expectedDirectory = ["RELEASE_NOTES.md", "assets/nested/icon.ico", "assets/obsidian.png", "assets/obsidian.svg", "assets/seal.png", "main.js", "manifest.json", "styles.css"];
  const expectedEntries = ["assets/nested/icon.ico", "assets/obsidian.png", "assets/obsidian.svg", "assets/seal.png", "main.js", "manifest.json", "RELEASE_NOTES.md", "styles.css"];
  assert.equal(basename(result.zipPath), "smart-workspace-1.2.3.zip");
  assert.equal(basename(result.notesArchivePath), "1.2.3.md");
  assert.deepEqual(await listFiles(result.packageDirectory), expectedDirectory);
  assert.deepEqual(result.entries, expectedEntries);
  const zip = await readFile(result.zipPath);
  assert.deepEqual(storedZipEntryNames(zip), expectedDirectory.map((name) => `smart-workspace/${name}`).sort());
  assert.equal(JSON.parse(storedZipFiles(zip).get("smart-workspace/manifest.json")!.toString("utf8")).version, "1.2.3");
  assert.equal(await readFile(historical, "utf8"), "historical-release");
  assert.equal(await readFile(join(result.packageDirectory, "RELEASE_NOTES.md"), "utf8"), await readFile(result.notesArchivePath, "utf8"));
  await verifyPackagedRelease(result);
  assert.ok(expectedDirectory.every((path) => !/^(src|tests|docs|node_modules)\//.test(path)));
});

test("版本递增与四处同步保留 versions.json 历史", async (context) => {
  assert.equal(bumpVersion("0.5.0", "patch"), "0.5.1");
  assert.equal(bumpVersion("0.5.0", "minor"), "0.6.0");
  assert.equal(bumpVersion("0.24.21", "major"), "1.0.0");
  const root = await mkdtemp(join(tmpdir(), "sws-version-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "manifest.json"), JSON.stringify({ id: "smart-workspace", version: "0.5.0", minAppVersion: "1.7.2" }));
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "smart-workspace", version: "0.5.0" }));
  await writeFile(join(root, "package-lock.json"), JSON.stringify({ version: "0.5.0", packages: { "": { version: "0.5.0" } } }));
  await writeFile(join(root, "versions.json"), JSON.stringify({ "0.4.0": "1.7.2", "0.5.0": "1.7.2" }));
  await mkdir(join(root, "docs"), { recursive: true });
  await writeFile(join(root, "docs", "USER_GUIDE.md"), "# USER GUIDE — Smart WorkSpace 0.5.0\n\nGuide\n");
  await synchronizeVersionFiles(root, "0.5.1");
  const [manifest, packageJson, lock, versions, userGuide] = await Promise.all([
    readFile(join(root, "manifest.json"), "utf8").then(JSON.parse),
    readFile(join(root, "package.json"), "utf8").then(JSON.parse),
    readFile(join(root, "package-lock.json"), "utf8").then(JSON.parse),
    readFile(join(root, "versions.json"), "utf8").then(JSON.parse),
    readFile(join(root, "docs", "USER_GUIDE.md"), "utf8")
  ]);
  assert.deepEqual([manifest.version, packageJson.version, lock.version, lock.packages[""].version], ["0.5.1", "0.5.1", "0.5.1", "0.5.1"]);
  assert.equal(versions["0.4.0"], "1.7.2");
  assert.equal(versions["0.5.0"], "1.7.2");
  assert.equal(versions["0.5.1"], "1.7.2");
  assert.match(userGuide, /^# USER GUIDE — Smart WorkSpace 0\.5\.1\n/);
});

test("deploy 同步运行文件和 assets，但保留 data.json 与其他目标文件", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "sws-deploy-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await writeFixture(root);
  const packaged = await packagePlugin(root);
  const target = join(root, "vault", ".obsidian", "plugins", "smart-workspace");
  await mkdir(join(target, "assets"), { recursive: true });
  await writeFile(join(target, "main.js"), "old-main");
  await writeFile(join(target, "data.json"), "user-settings");
  await writeFile(join(target, "keep.txt"), "keep");
  await writeFile(join(target, "assets", "obsolete.png"), "obsolete");

  await deployPlugin(packaged.packageDirectory, target);

  assert.equal(await readFile(join(target, "main.js"), "utf8"), "new-main");
  assert.equal(await readFile(join(target, "styles.css"), "utf8"), "new-styles");
  assert.equal(await readFile(join(target, "data.json"), "utf8"), "user-settings");
  assert.equal(await readFile(join(target, "keep.txt"), "utf8"), "keep");
  assert.deepEqual(await listFiles(join(target, "assets")), ["nested/icon.ico", "obsidian.png", "obsidian.svg", "seal.png"]);
});

test("deploy 必须显式指定正确的 Obsidian 插件目录", async () => {
  assert.throws(() => resolveDeployTarget([], {}, "C:\\workspace"), /Specify the Obsidian plugin directory/);
  assert.equal(
    resolveDeployTarget(["--target", "vault/.obsidian/plugins/smart-workspace"], {}, "C:\\workspace"),
    join("C:\\workspace", "vault", ".obsidian", "plugins", "smart-workspace")
  );

  const root = await mkdtemp(join(tmpdir(), "sws-deploy-guard-"));
  try {
    await writeFixture(root);
    const packaged = await packagePlugin(root);
    await assert.rejects(deployPlugin(packaged.packageDirectory, join(root, "wrong-target")), /Deploy target must end/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("开发部署直接使用源码运行文件，不生成或改写 dist 归档", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "sws-dev-deploy-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await writeFixture(root);
  const target = join(root, "vault", ".obsidian", "plugins", "smart-workspace");
  await mkdir(join(target, "assets"), { recursive: true });
  await writeFile(join(target, "data.json"), "user-settings");

  const result = await deployPlugin(root, target);

  assert.equal(result.version, "1.2.3");
  assert.equal(await readFile(join(target, "main.js"), "utf8"), "new-main");
  assert.equal(await readFile(join(target, "manifest.json"), "utf8").then(JSON.parse).then((value) => value.version), "1.2.3");
  assert.equal(await readFile(join(target, "data.json"), "utf8"), "user-settings");
  assert.deepEqual(await readdir(join(root, "dist")).catch(() => []), []);
});
