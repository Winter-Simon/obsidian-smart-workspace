import { cp, lstat, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { basename, dirname, relative, resolve, sep } from "node:path";

export const RUNTIME_FILES = ["main.js", "manifest.json", "styles.css"];
export const INSTALL_FILES = [...RUNTIME_FILES, "RELEASE_NOTES.md"];
export const RELEASE_DIRECTORY = "smart-workspace";
export const RELEASE_NOTES_FILE = "RELEASE_NOTES.md";
export const REQUIRED_RELEASE_ASSETS = ["assets/obsidian.png", "assets/obsidian.svg"];

const crcTable = new Uint32Array(256);
for (let index = 0; index < 256; index++) {
  let value = index;
  for (let bit = 0; bit < 8; bit++) {
    value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  crcTable[index] = value >>> 0;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

async function requireFile(path, label) {
  const info = await lstat(path).catch(() => null);
  if (!info?.isFile()) throw new Error(`Missing release file: ${label}`);
}

async function requireDirectory(path, label) {
  const info = await lstat(path).catch(() => null);
  if (!info?.isDirectory()) throw new Error(`Missing release directory: ${label}`);
}

export async function readManifest(path) {
  const manifest = JSON.parse(await readFile(path, "utf8"));
  if (typeof manifest.id !== "string" || manifest.id.length === 0) {
    throw new Error("manifest.json must contain a plugin id");
  }
  if (typeof manifest.version !== "string" || !/^[0-9A-Za-z][0-9A-Za-z.+-]*$/.test(manifest.version)) {
    throw new Error("manifest.json contains an invalid release version");
  }
  return manifest;
}

export function bumpVersion(version, bump) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) throw new Error(`Version must use MAJOR.MINOR.PATCH: ${version}`);
  const [major, minor, patch] = match.slice(1).map(Number);
  if (bump === "patch") return `${major}.${minor}.${patch + 1}`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  if (bump === "major") return `${major + 1}.0.0`;
  throw new Error(`Unsupported version bump: ${bump}`);
}

export function releaseNotesMarkdown(version, date, changes) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Invalid release notes version: ${version}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Invalid release notes date: ${date}`);
  if (!Array.isArray(changes) || changes.length < 2 || changes.length > 6 || changes.some((change) => typeof change !== "string" || !change.trim())) {
    throw new Error("Release notes require 2-6 non-empty changes");
  }
  return `# Smart WorkSpace ${version}\n\n${date}\n\n## Changes\n${changes.map((change) => `- ${change.trim()}`).join("\n")}\n`;
}

export function validateReleaseNotes(markdown, version) {
  if (!markdown.startsWith(`# Smart WorkSpace ${version}\n`)) {
    throw new Error(`RELEASE_NOTES.md must start with Smart WorkSpace ${version}`);
  }
  const changes = markdown.split(/\r?\n/).filter((line) => /^-\s+\S/.test(line));
  if (changes.length < 2 || changes.length > 6) throw new Error("RELEASE_NOTES.md must contain 2-6 changes");
  return changes;
}

export async function synchronizeVersionFiles(root, targetVersion) {
  const manifestPath = resolve(root, "manifest.json");
  const packagePath = resolve(root, "package.json");
  const lockPath = resolve(root, "package-lock.json");
  const versionsPath = resolve(root, "versions.json");
  const userGuidePath = resolve(root, "docs", "USER_GUIDE.md");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const packageJson = JSON.parse(await readFile(packagePath, "utf8"));
  const packageLock = JSON.parse(await readFile(lockPath, "utf8"));
  const versions = JSON.parse(await readFile(versionsPath, "utf8"));
  const currentVersions = [manifest.version, packageJson.version, packageLock.version, packageLock.packages?.[""]?.version];
  if (new Set(currentVersions).size !== 1) throw new Error(`Version files are out of sync: ${currentVersions.join(", ")}`);
  manifest.version = targetVersion;
  packageJson.version = targetVersion;
  packageLock.version = targetVersion;
  if (!packageLock.packages?.[""]) throw new Error("package-lock.json is missing packages['']");
  packageLock.packages[""].version = targetVersion;
  versions[targetVersion] = manifest.minAppVersion;
  const userGuideInfo = await lstat(userGuidePath).catch(() => null);
  let userGuide = null;
  if (userGuideInfo?.isFile()) {
    const currentGuide = await readFile(userGuidePath, "utf8");
    const nextGuide = currentGuide.replace(
      /^# USER GUIDE — Smart WorkSpace \d+\.\d+\.\d+\r?\n/,
      `# USER GUIDE — Smart WorkSpace ${targetVersion}\n`
    );
    if (nextGuide === currentGuide && !currentGuide.startsWith(`# USER GUIDE — Smart WorkSpace ${targetVersion}\n`)) {
      throw new Error("docs/USER_GUIDE.md is missing the versioned title");
    }
    userGuide = nextGuide;
  }
  const serialize = (value) => `${JSON.stringify(value, null, 2)}\n`;
  await writeFile(manifestPath, serialize(manifest));
  await writeFile(packagePath, serialize(packageJson));
  await writeFile(lockPath, serialize(packageLock));
  await writeFile(versionsPath, serialize(versions));
  if (userGuide !== null) await writeFile(userGuidePath, userGuide);
  return { previousVersion: currentVersions[0], version: targetVersion, minAppVersion: manifest.minAppVersion };
}

async function collectFiles(root, current = root) {
  const entries = await readdir(current, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const absolute = resolve(current, entry.name);
    if (entry.isDirectory()) files.push(...await collectFiles(root, absolute));
    else if (entry.isFile()) files.push({
      name: relative(root, absolute).split(sep).join("/"),
      data: await readFile(absolute)
    });
    else throw new Error(`Unsupported release asset: ${absolute}`);
  }
  return files.sort((left, right) => left.name.localeCompare(right.name, "en"));
}

function createZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const checksum = crc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x0021, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(entry.data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, entry.data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x0021, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(entry.data.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + entry.data.length;
  }

  const centralSize = centralParts.reduce((size, part) => size + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, ...centralParts, end]);
}

async function validateRuntimeSource(source) {
  for (const file of RUNTIME_FILES) await requireFile(resolve(source, file), file);
  await requireDirectory(resolve(source, "assets"), "assets");
  for (const file of REQUIRED_RELEASE_ASSETS) await requireFile(resolve(source, file), file);
}

async function copyRuntime(source, target, cleanTarget, releaseNotesSource) {
  if (cleanTarget) await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  for (const file of RUNTIME_FILES) {
    await cp(resolve(source, file), resolve(target, file));
  }
  const targetAssets = resolve(target, "assets");
  await rm(targetAssets, { recursive: true, force: true });
  await cp(resolve(source, "assets"), targetAssets, { recursive: true });
  if (releaseNotesSource) await cp(releaseNotesSource, resolve(target, RELEASE_NOTES_FILE));
}

export async function packagePlugin(root = resolve(import.meta.dirname, ".."), options = {}) {
  await validateRuntimeSource(root);
  const manifest = await readManifest(resolve(root, "manifest.json"));
  const releaseNotesPath = resolve(options.releaseNotesPath ?? resolve(root, RELEASE_NOTES_FILE));
  await requireFile(releaseNotesPath, RELEASE_NOTES_FILE);
  validateReleaseNotes(await readFile(releaseNotesPath, "utf8"), manifest.version);
  const dist = resolve(root, "dist");
  const packageDirectory = resolve(dist, RELEASE_DIRECTORY);
  const releasesDirectory = resolve(options.releasesDirectory ?? resolve(dist, "releases"));
  const zipPath = resolve(releasesDirectory, `${manifest.id}-${manifest.version}.zip`);
  const notesArchivePath = resolve(releasesDirectory, `${manifest.version}.md`);

  await mkdir(releasesDirectory, { recursive: true });
  await copyRuntime(root, packageDirectory, true, releaseNotesPath);
  const entries = await collectFiles(packageDirectory);
  const zipEntries = entries.map((entry) => ({ ...entry, name: `${RELEASE_DIRECTORY}/${entry.name}` }));
  await writeFile(zipPath, createZip(zipEntries));
  await cp(releaseNotesPath, notesArchivePath);
  return {
    packageDirectory,
    releasesDirectory,
    zipPath,
    notesArchivePath,
    version: manifest.version,
    entries: entries.map((entry) => entry.name),
    zipEntries: zipEntries.map((entry) => entry.name)
  };
}

export function storedZipEntryNames(buffer) {
  const names = [];
  for (let offset = 0; offset <= buffer.length - 46;) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) {
      offset++;
      continue;
    }
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    names.push(buffer.subarray(offset + 46, offset + 46 + nameLength).toString("utf8"));
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return names.sort();
}

export async function verifyPackagedRelease(result) {
  const allowed = /^(?:main\.js|manifest\.json|styles\.css|RELEASE_NOTES\.md|assets\/[^/].*)$/;
  if (result.entries.some((entry) => !allowed.test(entry))) throw new Error(`Release contains forbidden entries: ${result.entries.join(", ")}`);
  for (const required of INSTALL_FILES) {
    if (!result.entries.includes(required)) throw new Error(`Release is missing ${required}`);
  }
  for (const required of REQUIRED_RELEASE_ASSETS) {
    if (!result.entries.includes(required)) throw new Error(`Release is missing required asset ${required}`);
  }
  const manifest = await readManifest(resolve(result.packageDirectory, "manifest.json"));
  if (manifest.version !== result.version) throw new Error("Packaged manifest version does not match release version");
  if (basename(result.zipPath) !== `${manifest.id}-${manifest.version}.zip`) throw new Error("ZIP filename does not match manifest version");
  const actualZipEntries = storedZipEntryNames(await readFile(result.zipPath));
  if (JSON.stringify(actualZipEntries) !== JSON.stringify([...result.zipEntries].sort())) throw new Error("ZIP contents do not match the install directory");
  return { manifest, entries: result.entries, zipEntries: actualZipEntries };
}

function assertObsidianPluginTarget(target, pluginId) {
  const pluginDirectory = basename(target);
  const pluginsDirectory = basename(dirname(target));
  const obsidianDirectory = basename(dirname(dirname(target)));
  const same = (left, right) => process.platform === "win32"
    ? left.toLowerCase() === right.toLowerCase()
    : left === right;
  if (!same(pluginDirectory, pluginId) || !same(pluginsDirectory, "plugins") || !same(obsidianDirectory, ".obsidian")) {
    throw new Error(`Deploy target must end with .obsidian/plugins/${pluginId}`);
  }
}

export function resolveDeployTarget(args = process.argv.slice(2), env = process.env, cwd = process.cwd()) {
  let target = env.OBSIDIAN_PLUGIN_DIR;
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === "--target") {
      target = args[++index];
      if (!target) throw new Error("--target requires a directory");
    } else if (argument.startsWith("--target=")) {
      target = argument.slice("--target=".length);
    } else if (!argument.startsWith("-") && !target) {
      target = argument;
    } else {
      throw new Error(`Unknown deploy argument: ${argument}`);
    }
  }
  if (!target) {
    throw new Error("Specify the Obsidian plugin directory with --target or OBSIDIAN_PLUGIN_DIR");
  }
  return resolve(cwd, target);
}

export async function deployPlugin(source, target) {
  const resolvedSource = resolve(source);
  const resolvedTarget = resolve(target);
  await validateRuntimeSource(resolvedSource);
  const manifest = await readManifest(resolve(resolvedSource, "manifest.json"));
  assertObsidianPluginTarget(resolvedTarget, manifest.id);
  if (resolvedSource === resolvedTarget) throw new Error("Deploy source and target must be different directories");

  // The target root is deliberately never cleared: Obsidian owns data.json there.
  const releaseNotes = resolve(resolvedSource, RELEASE_NOTES_FILE);
  const hasReleaseNotes = (await lstat(releaseNotes).catch(() => null))?.isFile() ?? false;
  await copyRuntime(resolvedSource, resolvedTarget, false, hasReleaseNotes ? releaseNotes : undefined);
  return { target: resolvedTarget, version: manifest.version };
}
