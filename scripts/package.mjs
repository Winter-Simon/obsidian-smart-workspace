import { execFileSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { extensionFiles } from './extension-files.mjs';

const { id, version } = JSON.parse(await readFile('manifest.json', 'utf8'));
await mkdir('dist', { recursive: true });
const archive = resolve('dist', id + '-' + version + '.zip');
const files = ['LICENSE', 'THIRD-PARTY-NOTICES.txt', 'main.js', 'styles.css', 'manifest.json', 'assets/smart-workspace-icon.png',
  'assets/obsidian.png'];
files.push(...extensionFiles.map(name => 'extensions/smart-focus/' + name));
const extensionArchive = resolve('dist', 'smart-workspace-browser-extension-' + version + '.zip');
execFileSync('tar.exe', ['-a', '-cf', extensionArchive, ...extensionFiles.map(name => 'smart-focus/' + name)],
  { cwd: resolve('build', id, 'extensions') });
console.log(extensionArchive);
const extensionDir = resolve('build', id, 'extensions', 'smart-focus');
const extensionManifest = JSON.parse(await readFile(resolve(extensionDir, 'manifest.json'), 'utf8'));
const storeArchive = resolve('dist', 'smart-focus-store-' + extensionManifest.version + '.zip');
execFileSync('tar.exe', ['-a', '-cf', storeArchive, ...extensionFiles], { cwd: extensionDir });
console.log(storeArchive);
execFileSync('tar.exe', ['-a', '-cf', archive, ...files.map(name => id + '/' + name)], { cwd: 'build' });
console.log(archive);
