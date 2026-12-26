import { build } from 'esbuild';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

// Exercise the same modules as the desktop bundle. Keep only native host APIs at the boundary.
export async function runtime(entries, obsidian = {}, root = process.cwd()) {
  const compiled = await build({
    stdin: { contents: entries.map(name => "export * from './src/" + name + "';").join('\n'), resolveDir: root },
    external: ['obsidian', 'electron'], bundle: true, write: false, platform: 'node', format: 'cjs', target: 'es2022',
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(
    id => id === 'obsidian' ? obsidian : id === 'electron' ? {} : require(id), module, module.exports);
  return module.exports;
}
