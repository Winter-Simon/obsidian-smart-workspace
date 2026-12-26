import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';
const { focusLaunchColors } = await runtime(['focus/launch-colors']);

test('Focus launcher follows the workspace accent and honors the Obsidian color option', () => {
  assert.equal(focusLaunchColors('#140bc0',true).accent,'#a69dff');
  assert.equal(focusLaunchColors('#140bc0',false).accent,'#140bc0');
  for(const dark of [true,false]){
    assert.equal(focusLaunchColors('#167866',dark).accent,'#167866');
    assert.equal(focusLaunchColors('',dark,'rgb(18, 139, 96)').accent,'rgb(18, 139, 96)');
    assert.equal(focusLaunchColors('invalid',dark).accent,focusLaunchColors(undefined,dark).accent);
  }
});
test('Light accents in light mode and dark accents in dark mode remain legible',()=>{
  const rgb=s=>s.slice(1).match(/../g).map(v=>parseInt(v,16));
  const lum=c=>c.reduce((n,v,i)=>n+[.2126,.7152,.0722][i]*(v<=10.31475?v/3294.6:((v/255+.055)/1.055)**2.4),0);
  for(const dark of [true,false])for(const color of ['#fafff6','#ffe521','#010023','#019485','#674cce','#140bc0','#ff5984']){
    const {accent,ink}=focusLaunchColors(color,dark);
    const backdrop=rgb(accent).map((v,i)=>.14*v+.86*rgb(dark?'#202124':'#ffffff')[i]);
    const [a,b]=[lum(rgb(ink)),lum(backdrop)].sort((a,b)=>a-b);
    assert.ok((b+.05)/(a+.05)>=4.5, color+' '+ink+' '+dark);
  }
});

test('Prewarmed and hidden focus windows never poll Electron during workspace animations', async t => {
  const { EventEmitter } = await import('node:events');
  const { FocusDesktopFloat } = await runtime(['focus/desktop-float']);
  const intervals = new Map();
  let next = 0, native;
  class Window extends EventEmitter {
    constructor() { super(); native = this; }
    webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {} });
    async loadURL() {}
    isDestroyed() { return false; }
    getPosition() { return [0, 0]; }
    destroy() { this.emit('closed'); }
  }
  const screen = {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1100, height: 800 } }),
  };
  const previous = globalThis.window;
  globalThis.window = {
    require: () => ({ remote: { BrowserWindow: Window, screen } }),
    setInterval(callback, ms) { intervals.set(++next, ms); return next; },
    clearInterval(id) { intervals.delete(id); },
  };
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; });
  for (const density of ['compact', 'orb']) {
    const focus = { subscribe: () => () => {} };
    const timer = new FocusDesktopFloat(focus, {
      plan: () => ({ mode: 'classic' }), preferences: () => ({ enabled: true, density }),
    });
    await timer.prepare();
    assert.ok(native);
    assert.equal(intervals.size, 0);
    native.emit('show');
    native.emit('show');
    assert.deepEqual([...intervals.values()], [density === 'orb' ? 50 : 100, 90]);
    native.emit('hide');
    assert.equal(intervals.size, 0);
    native.emit('show');
    assert.equal(intervals.size, 2);
    timer.dispose();
    assert.equal(intervals.size, 0);
    native.emit('show');
    assert.equal(intervals.size, 0);
    native = null;
  }
});
