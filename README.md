# Smart WorkSpace

English · [简体中文](README.zh-CN.md)

Smart WorkSpace brings tasks, weekly planning, projects, habits and focus sessions into one Obsidian workspace. Plan a task for the week, work on it from the Today view and review your progress in Statistics. Quick notes go into your daily Markdown note.

**Windows desktop · Obsidian 1.15.1 or later**

[Download 2.0.13](https://github.com/Winter-Simon/smart-workspace-public/releases/tag/2.0.13) · [Browse the 2.x source](https://github.com/Winter-Simon/smart-workspace-public/tree/main)

## Install

1. Download `smart-workspace-desktop-2.0.13.zip` from the release page.
2. Extract the entire `smart-workspace-desktop` folder into the vault configuration folder under `plugins`. With the default configuration, the manifest should be at `.obsidian/plugins/smart-workspace-desktop/manifest.json`, alongside `main.js`, `styles.css`, `assets/` and `extensions/`.
3. In **Settings → Community plugins**, allow community plugins, refresh the list and enable **Smart WorkSpace**. Open the workspace from the command palette using **打开 Smart WorkSpace**.

To upgrade within the public 2.x line, disable the plugin, replace the distributed files and keep your existing `data.json` and `environment.json`. If you used an internal build with a different plugin ID, try the public build in a separate vault first. This package does not import that task store.

## Get started

- **Plan the week.** Create a task in **待办**, drag it onto a day in **规划** and add an estimate. Open **今日** to see what is scheduled for today.
- **Track progress.** Link tasks to a project, check off habits in the weekly grid and use **统计** to review progress.
- **Capture a thought.** Bind a daily-note folder before your first capture. In the **闪念** settings you can preview the destination and change the filename, heading, time format and keyboard shortcut.
- **Start a focus session.** The timer works on its own. For website-based focus rules, download the matching browser-extension ZIP from the release page (also included in the manual plugin ZIP), load its smart-focus folder in Chrome or Edge and pair it under **番茄钟 → 浏览器配对**. During an active session, the extension reports the active tab's domain to the plugin.

## Data and backup

Daily notes and project documents live in the vault as Markdown. Task journals and habit records use local structured files under `.smart-workspace/`. Local activity logging is optional and off by default. When enabled, it writes monthly JSONL files under `.smart-workspace/telemetry/` for personal analysis.

For a complete task backup, close Obsidian and copy **both** the entire vault, including its configuration folder, and `%LOCALAPPDATA%\SmartWorkSpace\SingleMachineTodo`. Restore the matching copies under the same Windows account, on the same machine and at the original vault path. Moving only the vault can prevent the task store from opening.

## Build from source

The public 2.x source is on the [main branch](https://github.com/Winter-Simon/smart-workspace-public/tree/main). On Windows with Git, Node.js and npm installed, run the following commands.

```powershell
git clone https://github.com/Winter-Simon/smart-workspace-public.git
cd smart-workspace-public
npm ci
npm run typecheck
npm run package
```

The plugin is built under `build/smart-workspace-desktop/`. The plugin and standalone browser extension ZIPs are written to `dist/`.

## License

Smart WorkSpace is licensed under the [MIT License](LICENSE). Copyright © 2026 Winter-Simon. Bundled third-party components retain their own licenses, listed in `THIRD-PARTY-NOTICES.txt` in the plugin ZIP.
