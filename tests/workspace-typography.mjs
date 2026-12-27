import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';
const { applyWorkspaceTypography, syncDialogFonts, SYSTEM_UI_FONT_STACK } = await runtime(['settings/workspace-typography']);

function surface() {
  const css = {};
  const style = {
    setProperty(key, value) { css[key] = value; },
    removeProperty(key) { delete css[key]; },
  };
  return { css, style, classList:{toggle(){}}, setCssProps(props){Object.assign(css, props);} };
}

test('Workspace and detached dialogs use identical glyph fallback without altering the host font', () => {
  const el=surface(), doc={body:surface()}, other={body:surface()};
  const settings={workspaceUiFontFamily:'Calibri, "Test CJK"', smartTitleFontFamily:'Title',
    progressRingFontFamily:'Digits', smartWordmarkFontFamily:'Brand', focusFontDisplay:'Legacy'};
  doc.body.style.setProperty('--font-interface','Decorative');
  applyWorkspaceTypography(el, settings);
  syncDialogFonts(doc, settings);
  syncDialogFonts(other, settings);
  assert.equal(el.css['--sws-font-body'], 'Calibri, "Test CJK", system-ui, sans-serif');
  assert.equal(doc.body.css['--sws-modal-font-body'], el.css['--sws-font-body']);
  assert.equal(doc.body.css['--sws-modal-font-title'], 'Title, var(--sws-modal-font-body)');
  assert.equal(doc.body.css['--sws-modal-font-numeric'], 'Digits, var(--sws-modal-font-body)');
  assert.equal(el.css['--sws-wordmark-font'], 'Brand, var(--sws-font-body)');
  assert.ok(!JSON.stringify(doc.body.css).includes('Legacy'));
  syncDialogFonts(doc, {workspaceUiFontFamily:'Arial'});
  assert.equal(doc.body.css['--sws-modal-font-body'],'Arial, system-ui, sans-serif');
  assert.equal(doc.body.css['--sws-modal-font-title'],'var(--sws-modal-font-body)');
  syncDialogFonts(doc);
  assert.deepEqual(doc.body.css, {'--font-interface':'Decorative'});
  assert.equal(other.body.css['--sws-modal-font-body'],el.css['--sws-font-body']);
  syncDialogFonts({body:null});
});

test('Blank follows Obsidian explicitly and legacy presets retain their defaults', () => {
  for (const [settings, expected] of [
    [{workspaceUiFontFamily:'  '},'var(--font-interface, system-ui)'],
    [{homepageFontFamily:'obsidian'},'var(--font-interface, system-ui)'],
    [{}, SYSTEM_UI_FONT_STACK],
  ]) {
    const el=surface(), doc={body:surface()};
    applyWorkspaceTypography(el,settings);
    syncDialogFonts(doc, settings);
    assert.equal(el.css['--sws-font-body'],expected);
    assert.equal(doc.body.css['--sws-modal-font-body'],expected);
  }
});
