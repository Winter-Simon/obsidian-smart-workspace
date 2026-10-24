import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = await readFile(resolve(root, "docs/USER_GUIDE.md"), "utf8");
const generated = `/** Generated from docs/USER_GUIDE.md by scripts/generate-user-guide.mjs. */\nexport const USER_GUIDE_MARKDOWN = ${JSON.stringify(source)};\n`;
await writeFile(resolve(root, "src/generated/user-guide.ts"), generated, "utf8");
