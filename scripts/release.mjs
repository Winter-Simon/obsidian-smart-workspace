import { spawn } from "node:child_process";
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  bumpVersion,
  packagePlugin,
  synchronizeVersionFiles,
  validateReleaseNotes,
  verifyPackagedRelease
} from "./release-utils.mjs";

const root = resolve(import.meta.dirname, "..");
const bump = parseBump(process.argv.slice(2));
const manifest = JSON.parse(await readFile(resolve(root, "manifest.json"), "utf8"));
const targetVersion = bumpVersion(manifest.version, bump);
const releaseNotesPath = resolve(root, "RELEASE_NOTES.md");
validateReleaseNotes(await readFile(releaseNotesPath, "utf8"), targetVersion);

const versionFiles = ["manifest.json", "package.json", "package-lock.json", "versions.json", "docs/USER_GUIDE.md"];
const originals = new Map(await Promise.all(versionFiles.map(async (file) => [file, await readFile(resolve(root, file), "utf8")])));
const docsReleasePath = resolve(root, "docs", "releases", `${targetVersion}.md`);
if ((await lstat(docsReleasePath).catch(() => null))?.isFile()) {
  throw new Error(`Release ${targetVersion} already exists; one TASK may only bump once`);
}

console.log(`Release Gate: ${manifest.version} -> ${targetVersion} (${bump})`);
await run("npm", ["test"]);
await run("npx", ["tsc", "--noEmit", "--skipLibCheck"]);

const rollbackDirectory = await mkdtemp(join(tmpdir(), "sws-release-rollback-"));
const installDirectory = resolve(root, "dist", "smart-workspace");
const previousInstallExists = (await lstat(installDirectory).catch(() => null))?.isDirectory() ?? false;
if (previousInstallExists) await cp(installDirectory, resolve(rollbackDirectory, "smart-workspace"), { recursive: true });
let packaged;

try {
  await synchronizeVersionFiles(root, targetVersion);
  await run("npm", ["run", "build"]);
  await mkdir(resolve(root, "docs", "releases"), { recursive: true });
  await cp(releaseNotesPath, docsReleasePath);
  await preserveLegacyReleaseZips(root);
  packaged = await packagePlugin(root, { releaseNotesPath });
  await verifyPackagedRelease(packaged);
  await verifyVersionState(root, targetVersion, manifest.minAppVersion);
  console.log(`Release Gate PASS: Smart WorkSpace ${targetVersion}`);
  console.log(`Install directory: ${packaged.packageDirectory}`);
  console.log(`Versioned ZIP: ${packaged.zipPath}`);
  console.log(`Release notes: ${docsReleasePath}`);
} catch (error) {
  await Promise.all([...originals].map(([file, content]) => writeFile(resolve(root, file), content)));
  await rm(docsReleasePath, { force: true });
  if (packaged) {
    await rm(packaged.zipPath, { force: true });
    await rm(packaged.notesArchivePath, { force: true });
  }
  await rm(installDirectory, { recursive: true, force: true });
  if (previousInstallExists) await cp(resolve(rollbackDirectory, "smart-workspace"), installDirectory, { recursive: true });
  throw error;
} finally {
  await rm(rollbackDirectory, { recursive: true, force: true });
}

function parseBump(args) {
  let bump = "";
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === "--bump") bump = args[++index] ?? "";
    else if (argument.startsWith("--bump=")) bump = argument.slice("--bump=".length);
    else throw new Error(`Unknown release argument: ${argument}`);
  }
  // Major release remains an explicit invocation; never infer it from default options.
  if (!new Set(["patch", "minor", "major"]).has(bump)) {
    throw new Error("Release requires an explicit --bump patch, minor, or major");
  }
  return bump;
}

function run(command, args) {
  const executable = process.platform === "win32" ? `${command}.cmd` : command;
  return new Promise((resolvePromise, reject) => {
    const child = spawn(executable, args, { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
    child.on("error", reject);
    child.on("exit", (code) => code === 0 ? resolvePromise() : reject(new Error(`${command} ${args.join(" ")} failed with exit code ${code}`)));
  });
}

async function preserveLegacyReleaseZips(projectRoot) {
  const dist = resolve(projectRoot, "dist");
  const releases = resolve(dist, "releases");
  await mkdir(releases, { recursive: true });
  for (const entry of await readdir(dist, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isFile() || !/^smart-workspace-\d+\.\d+\.\d+\.zip$/.test(entry.name)) continue;
    const target = resolve(releases, entry.name);
    if (!(await lstat(target).catch(() => null))) await cp(resolve(dist, entry.name), target);
  }
}

async function verifyVersionState(projectRoot, version, minAppVersion) {
  const [nextManifest, packageJson, packageLock, versions, userGuide] = await Promise.all([
    readJson(resolve(projectRoot, "manifest.json")),
    readJson(resolve(projectRoot, "package.json")),
    readJson(resolve(projectRoot, "package-lock.json")),
    readJson(resolve(projectRoot, "versions.json")),
    readFile(resolve(projectRoot, "docs", "USER_GUIDE.md"), "utf8")
  ]);
  const actual = [nextManifest.version, packageJson.version, packageLock.version, packageLock.packages?.[""]?.version];
  if (actual.some((value) => value !== version)) throw new Error(`Version synchronization failed: ${actual.join(", ")}`);
  if (versions[version] !== minAppVersion) throw new Error("versions.json does not contain the released minAppVersion");
  if (!userGuide.startsWith(`# USER GUIDE — Smart WorkSpace ${version}\n`)) throw new Error("docs/USER_GUIDE.md does not match the release version");
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}
