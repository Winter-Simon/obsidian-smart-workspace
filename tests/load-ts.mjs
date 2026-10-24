// Node ESM loader：为源码中的无扩展名相对导入补 `.ts` 扩展名。
// 让 node --test --experimental-strip-types 能直接跑含内部相对导入的源码模块，
// 而不需要改动源码或 tsconfig。
// 用法：node --loader ./tests/load-ts.mjs --test --experimental-strip-types tests/*.test.ts
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, extname, join } from "node:path";

const TS_EXTENSIONS = [".ts", ".tsx"];
const OBSIDIAN_SHIM = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), "obsidian-shim.mjs")).href;

/** 尝试把无扩展名的相对路径解析为 .ts 文件。 */
function tryResolveTs(specifier, parentURL) {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) return null;
  const parentPath = fileURLToPath(parentURL);
  const base = join(dirname(parentPath), specifier);
  const candidates = [base, ...TS_EXTENSIONS.map((ext) => `${base}${ext}`), join(base, "index.ts")];
  for (const candidate of candidates) {
    if (extname(candidate) && existsSync(candidate)) return pathToFileURL(candidate).href;
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "obsidian") return { url: OBSIDIAN_SHIM, shortCircuit: true };
  if (context.parentURL) {
    const resolved = tryResolveTs(specifier, context.parentURL);
    if (resolved) return { url: resolved, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
