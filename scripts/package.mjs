import { execFileSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const { id, version } = JSON.parse(await readFile('manifest.json', 'utf8'));
await mkdir('dist', { recursive: true });
const archive = resolve('dist', id + '-' + version + '.zip');
const files = ['THIRD-PARTY-NOTICES.txt', 'main.js', 'styles.css', 'manifest.json', 'assets/smart-workspace-icon.png',
  'assets/obsidian.png', 'assets/smart-workspace-icon.ico', 'assets/thought-editor.js', 'assets/thought-launcher.js', 'assets/thought-preload.cjs'];
execFileSync('tar.exe', ['-a', '-cf', archive, ...files.map(name => id + '/' + name)], { cwd: 'build' });
console.log(archive);
