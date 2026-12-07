import { execFileSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const { id, version } = JSON.parse(await readFile('manifest.json', 'utf8'));
await mkdir('dist', { recursive: true });
const archive = resolve('dist', id + '-' + version + '.zip');
const files = ['LICENSE', 'THIRD-PARTY-NOTICES.txt', 'main.js', 'styles.css', 'manifest.json', 'assets/smart-workspace-icon.png',
  'assets/obsidian.png', 'assets/smart-workspace-icon.ico', 'assets/thought-editor.js', 'assets/thought-launcher.js', 'assets/thought-preload.cjs'];
const extensionFiles = ['LICENSE', 'manifest.json', 'background.js', 'options.html', 'options.js', 'README.md'];
files.push(...extensionFiles.map(name => 'extensions/smart-focus/' + name));
const extensionArchive = resolve('dist', 'smart-workspace-browser-extension-' + version + '.zip');
execFileSync('tar.exe', ['-a', '-cf', extensionArchive, ...extensionFiles.map(name => 'smart-focus/' + name)],
  { cwd: resolve('build', id, 'extensions') });
console.log(extensionArchive);
execFileSync('tar.exe', ['-a', '-cf', archive, ...files.map(name => id + '/' + name)], { cwd: 'build' });
console.log(archive);
