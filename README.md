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

A new installation opens on demand and keeps your existing tabs. See the [first-use guide](README.en.md) for startup, daily notes and project files.

Open the command palette and choose Smart WorkSpace's **Today** command. Create a task and set its planned date. Open **Calendar** and select that date to find your task in the sidebar. Use the play button in **Today** to start a focus session.

![Open the Today sidebar and start a Pomodoro from the selected task](docs/images/showcase/en/overview.gif)

[View the Today still](docs/images/showcase/en/overview.png) · [Download the original-resolution video](docs/images/showcase/en/overview.mp4)

## Quick capture

Choose Quick Capture in the command palette or enable a global shortcut in settings. Start typing in the floating window and confirm the daily note location before the first write. When you save, the window closes and focus returns to the app you were using. Your entry appears under the quick capture heading in today’s daily note. You can customize the heading and timestamp format.

This Windows recording uses Ctrl + Alt + Shift + F10. The daily note also shows an English Pomodoro entry from a development build.

![Use the global shortcut from GitHub, save a thought, and find it in the Obsidian daily note](docs/images/showcase/en/capture.gif)

[View the quick capture still](docs/images/showcase/en/capture.png) · [Download the original-resolution video](docs/images/showcase/en/capture.mp4)

## Calendar

Select a day in **Schedule** to see its tasks, projects and key events. Scroll across months, filter important items or open the sidebar to set a reminder. **Review** uses the local day you completed each task, including tasks that never had a planned date.

![Click a day in the full month, then switch dates with the agenda sidebar open](docs/images/showcase/en/calendar.gif)

[View the calendar still](docs/images/showcase/en/calendar.png) · [Download the original-resolution video](docs/images/showcase/en/calendar.mp4)

## Pomodoro and Smart Focus

Press the play button beside a task to start a focus session. Set the number of rounds, the length of each round, and the breaks between them. Choose a horizontal bar, a vertical bar, or a circular bubble for the always-on-top timer. When you open a website blocked by your global Smart Focus rules, the timer shows an observation period, then interrupts the session if you stay on the site. The floating bubble shows what triggered the interruption. Configure app rules in the plugin and pair the Smart Focus browser extension to use website rules.

Kept sessions with at least 60 seconds of active focus go to history first. On a new installation, select **Also add to daily note** to preview an entry. Interruption details are omitted by default.

The demo uses the Smart Focus extension on a mock Zhihu page with a global block rule and a five-second observation period.

![Smart Focus observes a blocked site for five seconds and interrupts the Pomodoro](docs/images/showcase/en/focus.gif)

[View the Smart Focus still](docs/images/showcase/en/focus.png) · [Download the original-resolution video](docs/images/showcase/en/focus.mp4)

## Projects and progress

Select a project title to enter it. Use **Edit project** in the header for names, covers, types, dates and progress rules. Each project tracks its own tasks, metrics and completion independently of folders or links. Use **Data** for records and analysis.

Edit the main project note directly in the left pane or open the displayed note in a new tab. Use **More** to switch notes, link an existing note, or create a new one. Each project supports one additional note. Replacing the link preserves both files and their contents.

Your tasks and their details sit on the right. Collapse the left pane when you want to work through the list. The project overview calculates progress from the tasks and numeric metrics you choose.

![The project workspace with reference notes, tasks, and task details side by side](docs/images/showcase/en/projects.png)

[View the project overview](docs/images/showcase/en/project-overview.png)

Review the past 30 days in the project data view. The heatmap highlights days with entries, the bars compare how much you recorded each day, and the trend chart shows how the total changed over time.

![The project data view with the route checkpoint heatmap and daily bars](docs/images/showcase/en/project-data.png)

[View the cumulative trend in the same project](docs/images/showcase/en/project-trend.png)

## Email reminders

Choose a reminder time and a recipient, then preview the subject and message before sending. Reminders use your configured SMTP account. Keep Obsidian and the vault open for reminders to go out on time. Expired reminders are not resent automatically.

<img src="docs/images/showcase/en/reminders.png" alt="Task reminder settings and the email preview" width="520">

## Planner, habits, and statistics

In **Planner**, drag tasks to reorder them or move them between equal-width day columns. Click the arrow in the middle of the divider to collapse or expand the queue. Drop a task on the arrow to unschedule it, even when the queue is collapsed. Use the calendar at the top to jump to a date, scroll horizontally, or focus the board and press the left or right arrow key to move one day at a time.

In **Habits**, check in, follow streaks and review up to 52 weeks of history.

In **Statistics**, choose dates to compare completed tasks, effective focus time and writing. Hover over a day or use the arrow keys on the heatmap to highlight the corresponding period in the trend. Drag over either chart to narrow the range. **View details** expands the list below the chart.

Note statistics start when tracking first runs and count confirmed input in the Markdown editor. Pasted text is optional. The vault stores dates, file paths, deletion flags and counts in `.smart-workspace/writing.json`, without the text itself. [See what counts and how daily averages work](README.en.md#statistics).

## Workspace settings

Open **Settings → Smart WorkSpace** to change language, startup, left ribbon and accent color. Press `/` to search all settings, including collapsed options. Choose **Modified** to review changes and reset selected preferences. [Explore settings](README.en.md#workspace-settings).

## Browser pairing and backups

To use website rules, enable Smart Focus in **Pomodoro**. Export the extension from **Browser connection**, load it in your browser and confirm the pairing code.

To back up your tasks, close Obsidian and copy both your entire vault (including its configuration folder) and `%LOCALAPPDATA%\SmartWorkSpace\SingleMachineTodo`. Restore both copies on the same computer, under the same Windows account, with the vault at its original path.

[Usage and recovery guide (Chinese)](https://github.com/Winter-Simon/smart-workspace/blob/main/README.zh-CN.md) · [Release notes](https://github.com/Winter-Simon/smart-workspace/releases) · [Roadmap](https://github.com/Winter-Simon/smart-workspace/issues/1) · [Report an issue](https://github.com/Winter-Simon/smart-workspace/issues) · [MIT license](https://github.com/Winter-Simon/smart-workspace/blob/main/LICENSE)
