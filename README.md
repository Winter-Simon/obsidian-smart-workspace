# Smart WorkSpace

Smart WorkSpace brings daily notes, tasks, and projects together in Obsidian. Capture a thought while you work, schedule a task on your calendar, and start a Pomodoro from the task when the day comes. When you return to a project, your reference material, next steps, and recent progress are all in view.

And I'm new to software development, so this project may have some rough edges or things I've overlooked. If you encounter any issues, feedback and contributions are always welcome. Feel free to open an issue!
Requires Obsidian 1.15.1 or later on Windows.

[Install the plugin](https://community.obsidian.md/plugins/smart-workspace-desktop) · [User guide (Chinese)](https://github.com/Winter-Simon/smart-workspace/blob/main/README.zh-CN.md) · [简体中文](docs/overview.zh-CN.md)

## Installation

1. Open **Settings → Community plugins → Browse** in Obsidian on Windows.
2. Search for **Smart WorkSpace**, select **Install**, then **Enable**.
3. For manual installation, copy `main.js`, `styles.css`, and `manifest.json` from the release into `.obsidian/plugins/smart-workspace-desktop/` in your vault. Reload Obsidian and enable the plugin.

## Usage

Open the command palette and choose Smart WorkSpace's **Today** command. Create a task and set its planned date. Open **Calendar** and select that date to find your task in the sidebar. Use the play button in **Today** to start a focus session.

![The Today workspace with its task list and task details](https://raw.githubusercontent.com/Winter-Simon/smart-workspace/main/docs/images/showcase/overview.png)

## Quick capture

Press your global shortcut and start typing in the floating window. When you save, the window closes and focus returns to the app you were using. Your entry appears under the quick capture heading in today’s daily note. You can customize the heading and timestamp format.

![A thought captured from the desktop and saved to the daily note](https://raw.githubusercontent.com/Winter-Simon/smart-workspace/main/docs/images/showcase/capture.png)

## Calendar

Select a day in the monthly calendar to see its tasks and their projects in the sidebar. Pick a past date to revisit what you had planned, or a future date to see what’s coming up. You can set a reminder for a task from there.

![The calendar zooms in on a scheduled day and shows its tasks in the sidebar](https://raw.githubusercontent.com/Winter-Simon/smart-workspace/main/docs/images/showcase/calendar.gif)

[View the still calendar image](https://raw.githubusercontent.com/Winter-Simon/smart-workspace/main/docs/images/showcase/calendar.png)

## Pomodoro and Smart Focus

Press the play button beside a task to start a focus session. Set the number of rounds, the length of each round, and the breaks between them. Choose a horizontal bar, a vertical bar, or a circular bubble for the always-on-top timer. If you switch to an app or website on your blocklist, timing pauses and the bubble shows what triggered the interruption. Configure app rules in the plugin and pair the Smart Focus browser extension to use website rules.

![Pomodoro round settings and the three floating timer layouts](https://raw.githubusercontent.com/Winter-Simon/smart-workspace/main/docs/images/showcase/focus.png)

## Projects and progress

Keep reference material, working notes, and a reminder of where you left off in the left pane. Your tasks and their details sit on the right. Collapse the left pane when you want to work through the list. The project overview calculates progress from the tasks and numeric metrics you choose.

![Project overview and a workspace showing reference notes, tasks, and task details side by side](https://raw.githubusercontent.com/Winter-Simon/smart-workspace/main/docs/images/showcase/projects.png)

Review the past 30 days in the project data view. The heatmap highlights days with entries, the bars compare how much you recorded each day, and the trend chart shows how the total changed over time.

![Thirty days of project activity shown as a heatmap, daily bars, and a cumulative trend](https://raw.githubusercontent.com/Winter-Simon/smart-workspace/main/docs/images/showcase/project-data.png)

## Email reminders

Choose a reminder time and a recipient, then preview the subject and message before sending. Reminders use your configured SMTP account. Keep Obsidian and the vault open for reminders to go out on time. Expired reminders are not resent automatically.

![Task reminder settings alongside the email preview](https://raw.githubusercontent.com/Winter-Simon/smart-workspace/main/docs/images/showcase/reminders.png)

## Installation and backups

Open **Settings → Community plugins → Browse**, search for **Smart WorkSpace**, then install and enable it. To use website rules, export the Smart Focus extension from the Pomodoro browser pairing settings, load it in your browser, and confirm the pairing code.

To back up your tasks, close Obsidian and copy both your entire vault (including its configuration folder) and `%LOCALAPPDATA%\SmartWorkSpace\SingleMachineTodo`. Restore both copies on the same computer, under the same Windows account, with the vault at its original path.

[Usage and recovery guide (Chinese)](https://github.com/Winter-Simon/smart-workspace/blob/main/README.zh-CN.md) · [Release notes](https://github.com/Winter-Simon/smart-workspace/releases) · [Roadmap](https://github.com/Winter-Simon/smart-workspace/issues/1) · [Report an issue](https://github.com/Winter-Simon/smart-workspace/issues) · [MIT license](https://github.com/Winter-Simon/smart-workspace/blob/main/LICENSE)
