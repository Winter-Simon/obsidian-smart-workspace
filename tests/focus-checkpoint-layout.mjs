import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { runtime } from './support/runtime.mjs';

const browser = [
  process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(file => file && existsSync(file));

test('The classic target notice and both actions fit on first display, including wrapped headings', async t => {
  if (!browser) return t.skip('Set CHROME_PATH to run the Chromium layout check');
  const { focusCheckpointHtml } = await runtime(['focus/desktop-checkpoint']);
  const dir = await mkdtemp(join(tmpdir(), 'sw-checkpoint-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }));

  // Use fixed viewports inside the browser so native window borders and DPI do not affect the check.
  const cases = [['zh-CN', 460, 320], ['en', 460, 320], ['zh-CN', 320, 300], ['en', 320, 300]];
  const frames = cases.map(([language, width, height]) => {
    const html = focusCheckpointHtml(language).replaceAll('&', '&amp;').replaceAll('"', '&quot;');
    return `<iframe width="${width}" height="${height}" srcdoc="${html}"></iframe>`;
  });
  const page = join(dir, 'check.html');
  await writeFile(page, `<!doctype html><meta charset="utf-8">${frames.join('')}
    <script>
    window.onload = () => {
      const results = Array.from(window.frames, frame => {
        const narrow = frame.innerWidth === 320;
        frame.render({key: 'target:test', kind: 'target', subject: 'Focus task '.repeat(12),
          context: 'Todo', source: {kind: 'todo'}, seconds: narrow ? 359 * 60 : 1500,
          overtime: narrow ? '+1234:56' : '+04:32', autoBreak: false});
        const doc = frame.document;
        doc.getAnimations().forEach(animation => animation.finish());
        const content = doc.querySelector('.content');
        const hint = doc.querySelector('#persist');
        const actions = doc.querySelectorAll('#target-actions button');
        const visible = element => {
          const {left, top, width, height, bottom, right} = element.getBoundingClientRect();
          return width > 0 && height > 0 && left >= 0 && top >= 0 &&
            bottom <= frame.innerHeight && right <= frame.innerWidth &&
            doc.elementFromPoint(left + width / 2, top + height / 2) === element;
        };
        return {
          gap: content.getBoundingClientRect().bottom - hint.getBoundingClientRect().bottom,
          overflow: content.scrollHeight - content.clientHeight,
          readable: visible(hint) && Boolean(hint.innerText.trim()),
          buttons: [...actions].filter(visible).length,
        };
      });
      document.body.textContent = JSON.stringify(results);
    };
    </script>`);
  const html = execFileSync(browser, [
    '--headless', '--no-first-run', '--disable-background-networking', '--disable-extensions',
    '--user-data-dir=' + join(dir, 'profile'), '--dump-dom', pathToFileURL(page).href,
  ], { encoding: 'utf8', windowsHide: true, timeout: 30000, stdio: 'pipe' });
  const results = JSON.parse(html.match(/<body>(\[.*\])<\/body>/)?.[1] ?? '[]');
  assert.equal(results.length, cases.length);
  for (const [i, result] of results.entries()) {
    const context = cases[i].join(' ') + ' ' + JSON.stringify(result);
    assert.ok(result.readable && result.gap > 0, context);
    assert.equal(result.overflow, 0, context);
    assert.equal(result.buttons, 2, context);
  }
});
