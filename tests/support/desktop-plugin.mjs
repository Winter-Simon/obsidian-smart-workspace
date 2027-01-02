import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { pluginId, configDir } from './desktop-vault.mjs';
const require = createRequire(import.meta.url);

// Only the Obsidian host boundary is stubbed. The exported plugin, startup,
// durable storage, error routing and built-in Focus lifecycle are real.
export async function pluginHarness(vault, files = require('node:fs/promises')) {
  const commands = new Map(), ribbons = [], notices = [], ready = [], events = [];
  const pluginData = new Map();
  class FileSystemAdapter {
    getBasePath() { return vault.options.vaultRoot; }
  }
  class Plugin {
    constructor(app,manifest) { this.app = app; this.manifest = manifest; }
    async loadData() { return pluginData.get('data') ?? null; }
    async saveData(value) { pluginData.set('data',value); events.push('saveData'); }
    addCommand(command) { commands.set(command.id,command); }
    addRibbonIcon(icon,label,callback) {
      const entry = { icon,label,callback,remove() { entry.removed=true; } };
      ribbons.push(entry);
      return entry;
    }
    register() {}
    registerEvent() {}
    registerDomEvent() {}
    addChild() { events.push('focus'); throw Error('unexpected focus activation'); }
    registerView() { events.push('view'); }
  }
  class Notice { constructor(message) { notices.push(message); } hide() {} }
  class Modal {
    open() { events.push('recovery modal'); }
    close() {}
  }
  const obsidian = new Proxy({ Plugin, Modal, FileSystemAdapter, Notice, getLanguage:()=> 'zh-CN', normalizePath:x=>x,
    Platform:{isDesktopApp:true,isWin:true}, moment:()=>({}) }, {get:(t,k)=>t[k]??class {}});
  const compiled = await build({entryPoints:['src/dev/todo-standalone-plugin.ts'], bundle:true,platform:'node',
    external:['obsidian','electron','@codemirror/*','@lezer/*'], target:'es2022', format:'cjs', write:false});
  const module = {exports:{}};
  new Function('require','module','exports',compiled.outputFiles[0].text)(
    id=>id==='obsidian'?obsidian:id==='electron'?{}:id==='node:fs/promises'?files:require(id), module,module.exports);
  const adapter = Object.assign(new FileSystemAdapter(),vault.adapter);
  const app = {
    plugins: { enabledPlugins:new Set(), plugins:{} }, vault:{ adapter, configDir, on() {} },
    workspace: { onLayoutReady:fn=>ready.push(fn), getLeavesOfType:()=>[] },
  };
  const plugin = new module.exports.default(app,{ id:pluginId });
  return { plugin,events,commands,ribbons,notices,ready,pluginData,adapter };
}
