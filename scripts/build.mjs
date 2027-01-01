import * as esbuild from 'esbuild';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { extensionFiles } from './extension-files.mjs';
import { obsidianExternals } from './obsidian-externals.mjs';

import { bundledLicenses } from './bundled-licenses.mjs';

async function readText(file) {
  return (await readFile(file, 'utf8')).replace(/\r\n/g, '\n');
}

const manifestText = await readText('manifest.json');
const manifest = JSON.parse(manifestText);
const output = join('build', manifest.id);
const assets = join(output, 'assets');
await mkdir(assets, { recursive: true });
const extension = join('extensions', 'smart-focus');
await mkdir(join(output, extension), { recursive: true });
const embeddedExtension = {};
for (const file of extensionFiles) {
  const source = file === 'LICENSE' ? file : join(extension, file);
  const bytes = file.endsWith('.png') ? await readFile(source) : Buffer.from(await readText(source));
  await writeFile(join(output, extension, file), bytes);
  embeddedExtension[file] = file.endsWith('.png')
    ? { base64: bytes.toString('base64') } : { text: bytes.toString('utf8') };
}
// The repository navigation links do not resolve inside a user's vault.
const guide = Object.fromEntries(await Promise.all(['zh-CN', 'en'].map(async language => {
  const text = await readText('README.' + language + '.md');
  return [language, text.replace(/^(# [^\n]+\n\n)\[[^\n]+\n\n/, '$1')];
})));
const imageFiles = ['obsidian.png', 'smart-workspace-icon.png'];
const embeddedImages = Object.fromEntries(await Promise.all(imageFiles.map(async name => [
  name, (await readFile(join('assets', name))).toString('base64'),
])));
const main = await esbuild.build({
  metafile: true, entryPoints: ['src/dev/todo-standalone-plugin.ts'],
  outfile: join(output, 'main.js'),
  bundle: true, minify: true, charset: 'utf8', format: 'cjs', platform: 'node', target: 'es2022',
  external: obsidianExternals,
  define: { __SWS_FOCUS_BRIDGE_ONLY__: 'true', __SWS_FOCUS_START_PROBE__: 'false',
    __SWS_BUNDLED_EXTENSION__: JSON.stringify(embeddedExtension),
    __SWS_BUNDLED_IMAGES__: JSON.stringify(embeddedImages) },
  plugins: [{ name: 'user-guide', setup(build) {
    build.onLoad({ filter: /[/\\]generated[/\\]user-guide\.ts$/ }, () => ({
      contents: 'export const USER_GUIDE_MARKDOWN = ' + JSON.stringify(guide),
    }));
  } }],
});
for (const file of imageFiles) {
  await copyFile(join('assets', file), join(assets, file));
}
const css = ['src/base.css', 'src/habits/dashboard-style.css', 'src/settings/active-workspace-settings-style.css', ...['todo-workspace', 'planner-workspace', 'sw022-calendar-project', 'project-overview', 'statistics-review', 'note-links', 'project-masthead', 'project-data', 'workspace-sync'].map(name => 'src/dev/' + name + '.css')];
await writeFile(join(output, 'styles.css'), (await Promise.all(css.map(readText))).join('\n'));
await writeFile(join(output, 'manifest.json'), manifestText);
await copyFile('LICENSE', join(output, 'LICENSE'));

const notices = await bundledLicenses([main]);
await writeFile(join(output, 'THIRD-PARTY-NOTICES.txt'), notices);
const license = await readText('LICENSE');
await writeFile(join(output, 'main.js'), '\n/*!\n' + (license + '\n' + notices).replaceAll('*/', '* /') + '\n*/\n', { flag: 'a' });
// Also expose the production plugin files at the repository root for public review tools.
for (const file of ['main.js', 'styles.css']) {
  await copyFile(join(output, file), file);
}
