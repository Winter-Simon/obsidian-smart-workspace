import esbuild from "esbuild";
import process from "process";
import builtins from "builtin-modules";

const production = process.argv[2] === "production";
// The independent editor runs in every Thought BrowserWindow. Minifying its
// standalone bundle reduces cold-load JS parsing and avoids shipping upstream
// documentation comments (and their whitespace) as runtime source.
const thoughtEditorOptions = { entryPoints: ["src/thoughts/editor.ts"], bundle: true, format: "iife", platform: "browser", target: "es2022", outfile: "assets/thought-editor.js", sourcemap: false, minify: true, logLevel: "info" };
const thoughtLauncherOptions = { ...thoughtEditorOptions, entryPoints: ["src/thoughts/launcher-client.ts"], outfile: "assets/thought-launcher.js" };

const buildOptions = {
  banner: {
    js: "/* SMART Homepage */"
  },
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian",
    "electron",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr",
    ...builtins
  ],
  format: "cjs",
  target: "es2022",
  logLevel: "info",
  sourcemap: production ? false : "inline",
  treeShaking: true,
  outfile: "main.js"
};

if (production) {
  await esbuild.build(thoughtEditorOptions);
  await esbuild.build(thoughtLauncherOptions);
  await esbuild.build(buildOptions);
} else {
  const thoughtEditor = await esbuild.context(thoughtEditorOptions);
  await thoughtEditor.watch();
  const thoughtLauncher = await esbuild.context(thoughtLauncherOptions);
  await thoughtLauncher.watch();
  const context = await esbuild.context(buildOptions);
  await context.watch();
}
