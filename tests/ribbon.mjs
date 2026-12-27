import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runtime } from './support/runtime.mjs';

const { ribbonInsertion, moveRibbonItem, syncWorkspaceLauncher, syncRibbonPageVisibility, cyclePrimaryRibbon, ribbonPreferences, ribbonPages, WORKSPACE_PAGES, orderedWorkspacePages, desktopStartup } =
  await runtime(['render/ribbon-order', 'render/primary-ribbon-navigation', 'settings/desktop-startup']);

test('One workspace launcher on first install and on the earlier unconfigured 2.1 preview', async () => {
  const { data } = await desktopStartup(null, {exists: async () => false}, '.obsidian', 'smart-workspace-desktop', 'en');
  for (const raw of [data.activeWorkspaceAppearance, {openOnStartup:false}, {}]) {
    const prefs = ribbonPreferences(raw);
    assert.equal(prefs.workspaceRibbonMode, 'single');
    assert.deepEqual(ribbonPages(prefs), []);
  }
});
test('A native house opens the workspace without page styling and yields to pinned shortcuts', () => {
  const calls = [];
  const classes = new Set();
  const button = {
    dataset: {}, attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    classList: { toggle(name, on) { if (on) classes.add(name); else classes.delete(name); } },
  };
  let opens = 0;
  const host = {
    addRibbonIcon(icon, title, action) { calls.push({icon, title, action}); return button; },
    openWorkspace() { opens++; },
  };
  let launcher;
  for (const mode of ['all', 'custom', 'hidden', 'single', 'all', 'custom', 'hidden', 'single']) {
    launcher = syncWorkspaceLauncher(host, launcher, mode);
    if (!launcher) {
      assert.notEqual(mode, 'single');
      assert.equal(calls.length, 0);
      continue;
    }
    assert.equal(calls.length, 1);
    assert.equal(calls[0].icon, 'house');
    assert.equal(calls[0].title, 'Smart WorkSpace');
    assert.deepEqual([...classes], mode === 'single' ? [] : ['sws-navigation-disabled']);
    assert.equal(launcher.attributes['aria-current'], undefined);
    assert.ok(launcher.attributes['aria-label']);
    assert.equal(launcher.dataset.smartWorkspaceNav, 'workspace');
  }
  calls[0].action();
  assert.equal(opens, 1);
});
test('Only pinned pages enable scrolling and the shared native ribbon keeps its own tooltips', () => {
  const attributes = new Set(), hidden = new Set();
  const parentElement = {
    matches: selector => selector === '.side-dock-actions',
    toggleAttribute(name, on) { if (on) attributes.add(name); else attributes.delete(name); },
  };
  const navigation = new Map(WORKSPACE_PAGES.map(({id}) => [id, {
    parentElement, classList: { toggle(name, on) {
      assert.equal(name, 'sws-navigation-disabled');
      if (on) hidden.add(id); else hidden.delete(id);
    } },
  }]));
  for (const mode of ['all', 'single', 'custom', 'hidden', 'all', 'single']) {
    const pages = ribbonPages(ribbonPreferences({ workspaceRibbonMode: mode }));
    syncRibbonPageVisibility(navigation, pages);
    assert.deepEqual([...attributes], pages.length ? ['data-smart-workspace-ribbon-actions'] : []);
    assert.deepEqual([...navigation.keys()].filter(id => !hidden.has(id)), pages.map(page => page.id));
  }
});
test('Legacy visibility survives an upgrade and does not change page order or startup behavior', () => {
  for (const [enabled, mode] of [[true, 'all'], [false, 'hidden']]) {
    const prefs = ribbonPreferences({workspaceRibbonEnabled: enabled, openOnStartup: true});
    assert.equal(prefs.workspaceRibbonMode, mode);
    assert.equal(ribbonPages(prefs).length, enabled ? 7 : 0);
    assert.equal(prefs.workspaceRibbonEnabled, enabled);
    assert.deepEqual(ribbonPreferences(prefs), prefs);
    assert.equal('openOnStartup' in prefs, false);
  }
});
test('Custom pages filter unknown and duplicate ids, persist across mode changes and leave the full menu intact', () => {
  const raw = { workspaceRibbonMode:'custom', workspaceRibbonPages:['habits','bogus','habits','calendar'] };
  const prefs = ribbonPreferences(raw);
  assert.deepEqual(ribbonPages(prefs).map(page => page.id), ['calendar','habits']);
  for (const mode of ['single','hidden','all']) {
    const next = ribbonPreferences({...prefs, workspaceRibbonMode:mode});
    assert.deepEqual(ribbonPreferences({...next, workspaceRibbonMode:'custom'}), prefs);
  }
  assert.equal(orderedWorkspacePages(['projects']).length, WORKSPACE_PAGES.length);
  assert.equal(ribbonPreferences({ workspaceRibbonMode:'bad' }).workspaceRibbonMode, 'single');
  assert.deepEqual(ribbonPreferences({workspaceRibbonPages:[null,'bad']}).workspaceRibbonPages,['dispatch']);
});

test('Tab and Shift+Tab work without registered page icons and leave inputs, dialogs and chords alone', () => {
  class Element { closest() { return null; } }
  const body = new Element();
  const doc = { body, defaultView: {Element}, querySelectorAll: () => [] };
  const root = { isConnected:true, ownerDocument:doc };
  const order = orderedWorkspacePages(['calendar','projects']).map(page => page.id);
  const press = (current, extra = {}) => {
    const event = { key:'Tab', composedPath:() => [body], preventDefault() { this.consumed = true; },
      stopPropagation() {}, ...extra };
    let destination;
    cyclePrimaryRibbon(event, root, current, new Map(), page => { destination = page; }, order);
    assert.equal(Boolean(event.consumed), Boolean(destination));
    return destination;
  };
  assert.equal(press('calendar'), 'projects');
  assert.equal(press('calendar', {shiftKey:true}), order.at(-1));
  assert.equal(press(order.at(-1)), 'calendar');
  for (const extra of [{ctrlKey:true},{altKey:true},{isComposing:true},{defaultPrevented:true},{key:'Enter'}])
    assert.equal(press('calendar', extra), undefined);
  body.closest = () => ({});
  assert.equal(press('calendar'), undefined);
  body.closest = () => null;
  doc.querySelectorAll = () => [{getClientRects:() => [1],checkVisibility:() => true}];
  assert.equal(press('calendar'), undefined);
});

test('Dropping above or below a ribbon icon works in both directions for every page pair', () => {
  const ids = ['dispatch','habits','calendar','inbox','week','projects','statistics'];
  const rows = ids.map((id,i) => ({item:{id},center:64+i*38}));
  for (const source of rows) for (const target of rows) {
    if (source === target) continue;
    for (const side of [-1,1]) {
      const items = rows.map(r=>r.item);
      const predicted = ribbonInsertion(rows,source.item,target.center+side*8);
      const expected = items.filter(item=>item!==source.item);
      expected.splice(expected.indexOf(target.item)+(side>0?1:0),0,source.item);
      const changed = expected.some((v,i)=>v!==items[i]);
      assert.equal(moveRibbonItem(items,source.item,predicted),changed);
      assert.deepEqual(items,expected);
    }
  }
});

test('Native hidden items retain their state and unrelated actions keep their relative order', () => {
  const invisible = {hidden:true}, home = {}, other = {}, projects = {}, last = {}, stale = {};
  const items = [invisible,home,other,projects,last];
  const rows = [home,other,projects,last].map((item,i)=>({item,center:[36,70,104,142][i]}));
  assert.ok(moveRibbonItem(items,home,ribbonInsertion(rows,home,99)));
  assert.deepEqual(items,[invisible,other,home,projects,last]);
  assert.ok(moveRibbonItem(items,home,ribbonInsertion(rows,home,167)));
  assert.deepEqual(items,[invisible,other,projects,last,home]);
  assert.equal(invisible.hidden,true);
  for (const [source,anchor] of [[stale,projects],[home,stale],[other,other]]) {
    assert.equal(moveRibbonItem(items,source,anchor),false);
    assert.deepEqual(items,[invisible,other,projects,last,home]);
  }
});
