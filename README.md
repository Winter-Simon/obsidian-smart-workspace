# Smart WorkSpace

[简体中文](README.zh-CN.md) · [Download](https://github.com/Winter-Simon/smart-workspace-public/releases/latest) · [Release notes](https://github.com/Winter-Simon/smart-workspace-public/releases)

A personal workspace for Obsidian on Windows. Drag an unscheduled task onto your week, open it in **Today** when it is time to work, and start a focus session from the task itself. Projects, habits and daily notes share the same workspace.

![Today’s task list, project progress and floating Pomodoro timer](docs/images/showcase/overview.webp)

*Preview of the upcoming typography with fictional data from a demo vault.*

<details>
<summary>Desktop feature gallery</summary>

### Global quick capture

![Global quick capture](docs/images/showcase/capture.webp)

Press Alt+Q to capture a thought and append it to your daily note.

### Calendar tasks

![Calendar tasks](docs/images/showcase/calendar.webp)

Scan the month, then open a date to see its tasks and linked projects.

### Email reminders

![Email reminders](docs/images/showcase/reminders.webp)

Choose when to be reminded and preview the email before sending through your configured SMTP account.

### Pomodoro and Smart Focus

![Pomodoro and Smart Focus](docs/images/showcase/focus.webp)

Start a focus timer from a task and choose the focus policy for that task.

### Project management

![Project management](docs/images/showcase/projects.webp)

Compare deadlines and progress, then open a project to work through its tasks.

</details>

## From a weekly plan to a finished task

Suppose you are hosting a reading group on Friday.

1. In **Tasks (待办)**, add “Draft the reading group outline” and a subtask for choosing three discussion questions.
2. Open **Planning (规划)** and drag the task from the unscheduled queue onto Thursday. Add a time estimate to see how much of the day is already spoken for.
3. On Thursday, open **Today (今日)**. Start the timer next to the outline, then check off the task when it is ready. In **Statistics (统计)**, review completed work and focus time.

## Elsewhere in the workspace

| When you want to… | Open… |
| --- | --- |
| Keep related tasks with their project documents | **Projects (项目)**. Create a project and link tasks to it. |
| Record a routine or look back at a particular day | **Habits (习惯)** for the weekly check-in grid, or **Calendar (日历)** for tasks and key events by date. |
| Save a thought while working | **Quick capture (闪念)**. Bind a daily-note folder and preview the exact filename and heading. The shortcut, timestamp and destination are configurable. |
| Use website rules during a focus session | **Pomodoro → Browser pairing (番茄钟 → 浏览器配对)**. The optional Smart Focus extension sends the active site's domain to the local plugin during focus. The ordinary timer works on its own. |

## Install

**Windows desktop · Obsidian 1.15.1 or later**

1. On the [release page](https://github.com/Winter-Simon/smart-workspace-public/releases/latest), download the asset named `smart-workspace-desktop-<version>.zip`.
2. Extract the **entire** `smart-workspace-desktop` folder into your vault's configuration folder under `plugins`. With the default configuration, the manifest will be at `.obsidian/plugins/smart-workspace-desktop/manifest.json`.
3. In **Settings → Community plugins**, enable **Smart WorkSpace**. Run **打开 Smart WorkSpace** from the command palette.

For an update under the same plugin ID, disable the plugin and replace the distributed files. Keep `data.json` and `environment.json`. If your previous installation used a different ID, try this release in a separate vault first. It does not import the old task store.

<details>
<summary>Set up the optional browser extension in 2.0.13</summary>

The desktop ZIP includes the `smart-focus` folder. You can also get the matching browser-extension ZIP from the same release. Load the extracted folder in Chrome or Edge using developer mode. In **番茄钟 → 浏览器配对**, choose **生成并复制**, paste the key into the extension's options, select the browser and enable it. Back in the workspace, choose **检测连接**.

</details>

## Your data and backups

Daily notes and project documents are Markdown files in your vault. Task journals and habit records live under `.smart-workspace/`. Optional activity logging is off by default. When enabled, it records activity types and durations locally without task titles or note text.

**To back up tasks**, close Obsidian and copy both the entire vault (including its configuration folder) and `%LOCALAPPDATA%\SmartWorkSpace\SingleMachineTodo`. Restore the matching copies on the same machine, under the same Windows account and at the original vault path. A vault-only copy can leave the task store unable to open.

## Development

On Windows, clone the repository and run the following commands from its root with Node.js and npm installed.

```powershell
npm ci
npm run typecheck
npm run package
```

The plugin files are written to `build/smart-workspace-desktop/` and the ZIPs to `dist/`. To report a problem, include the plugin version, Obsidian version and steps to reproduce. [Open an issue](https://github.com/Winter-Simon/smart-workspace-public/issues)

## License

[MIT](LICENSE). Bundled components retain the licenses listed in the release package's `THIRD-PARTY-NOTICES.txt`.
