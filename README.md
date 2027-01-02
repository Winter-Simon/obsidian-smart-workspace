# Smart WorkSpace

Plan your day in Obsidian with your project notes, tasks and calendar side by side. Start a timer from a task, capture an idea in your daily note and see what you finished this week.

**Windows desktop · Obsidian 1.15.1+**  |  [Install](https://community.obsidian.md/plugins/smart-workspace-desktop) · [Latest release](https://github.com/Winter-Simon/obsidian-smart-workspace/releases/latest) · [User guide](README.en.md) · [简体中文](docs/overview.zh-CN.md)

[**New in 2.2.0**](https://github.com/Winter-Simon/obsidian-smart-workspace/releases/tag/2.2.0) · Track project progress with charts and pick up your work on a second Windows PC. [Back up the original vault before upgrading](README.en.md#backups). Edit on one PC at a time and let file sync finish on both before switching.

**2.2.1 preview for Windows** · Sequential editing remains the default. Use the same preview build on every PC. The optional **Workspace sync and devices** command lets enrolled PCs edit offline and review conflicting changes. [Setup and limits](README.en.md#optional-asynchronous-editing-in-221) · [异步编辑与恢复](docs/async-sync.zh-CN.md)

## A walk through Smart WorkSpace

How much time does the step-free route around White Elm Bridge add to the walk? Open **City Walk Map**. The route notes are on the left and tasks are grouped by date in the middle. Select the bridge survey to see what to measure on the right.

![City Walk Map in Obsidian. Switch from the route note and tasks to 30 days of checkpoints, then return through the project overview.](docs/images/showcase/en/projects.gif)

[Project workspace](docs/images/showcase/en/projects.png) · [Overview](docs/images/showcase/en/project-overview.png) · [Daily checkpoints](docs/images/showcase/en/project-data.png) · [Cumulative trend](docs/images/showcase/en/project-trend.png) · [Full-resolution MP4](docs/images/showcase/en/projects.mp4)

These six demos were recorded in a sample vault using Smart WorkSpace 2.1.0 and Obsidian for Windows.

[Get started](#get-started) · [Planner](#plan-the-next-walk) · [Calendar](#compare-plans-with-results) · [Quick Capture](#save-an-idea-to-your-daily-note) · [Statistics](#find-the-notes-behind-the-chart) · [Settings](#make-it-yours) · [Backups](#back-up-your-tasks)

## Get started

1. Open **Settings → Community plugins → Browse**, search for **Smart WorkSpace**, then install and enable it.
2. Run **Open Smart WorkSpace** from the command palette or click Home on the left ribbon. Your open notes stay in place.
3. Add a task in **Today** and press the play button beside it to start a Pomodoro. For a task without a date, start in **Tasks** and schedule it later in **Planner**.

[See Today](docs/images/showcase/en/today.png) · [First-use guide](README.en.md#first-use)

<details>
<summary>Install or update manually</summary>

Download `main.js`, `styles.css` and `manifest.json` from the [latest release](https://github.com/Winter-Simon/obsidian-smart-workspace/releases/latest). With Obsidian closed, put all three files in `.obsidian/plugins/smart-workspace-desktop/` in your vault. When updating, replace only these three files and keep your settings and data. Reopen Obsidian and enable the plugin.

</details>

## Plan the next walk

Drag **Map the riverside benches** from **To schedule** into tomorrow's column. The estimate counts toward that day's workload. Collapse the queue and open Calendar to check tomorrow's list. If plans change, drag the task to another day or drop it on the divider arrow to unschedule it.

![Move the bench survey to tomorrow, collapse the queue and check the task in Calendar.](docs/images/showcase/en/planner.gif)

[Planner screenshot](docs/images/showcase/en/planner.png) · [Full-resolution MP4](docs/images/showcase/en/planner.mp4)

<details>
<summary>Keep the route notes and the task list together</summary>

Open a project to edit its main Markdown note in the left pane. Click a link in the preview to open a note, heading or block in a new tab, or a website in your browser. Use **More** to link an existing note or create one additional note. Switching the link preserves both files. Collapse the note pane for more room to work through tasks.

On the overview, highlight projects due soon or handpick one to four. You can also use **Cards** or **Project list**. Click the pencil in the header to choose which tasks and metrics count toward progress. In **Data**, compare daily checkpoints with the running total over 30 days. [Project guide](README.en.md#projects)

</details>

## Compare plans with results

Choose a date in **Schedule** to see its tasks and key events. Right-click a date to open the new task dialog, or type a task in the sidebar and press Enter. Once you submit it, the task appears at the top of that day's list.

Switch to **Review** to see what you actually finished. A task planned for Monday and completed on Tuesday appears in Tuesday's review. Unscheduled tasks count too.

![Select a day in the month, switch from Schedule to Review, then return to the agenda.](docs/images/showcase/en/calendar.gif)

[Calendar screenshot](docs/images/showcase/en/calendar.png) · [Full-resolution MP4](docs/images/showcase/en/calendar.mp4) · [Calendar and habits](README.en.md#calendar-and-habits)

## Save an idea to your daily note

> Add a photo of the ramp to the bridge directions.

Open **Quick Capture** from the command palette. Check the file, heading and text in the first preview. Choose **Confirm and write**, then open today's note to find the new line below your earlier entries. **Skip this time** keeps your draft. You can change the shortcut, heading and timestamp format.

![Type a reminder about the ramp, preview its destination and find the saved line in today's Markdown note.](docs/images/showcase/en/journal.gif)

[Preview screenshot](docs/images/showcase/en/preview.png) · [Full-resolution MP4](docs/images/showcase/en/journal.mp4) · [Daily note settings](README.en.md#daily-notes)

## Find the notes behind the chart

Switch between **Tasks**, **Focus** and **Notes** for the same dates. In this recording, drag across ten days of a 30-day writing chart, expand **View details** to see the six notes behind the numbers, then restore the full range.

![Select ten days on the writing trend, inspect the individual notes and restore the 30-day view.](docs/images/showcase/en/statistics.gif)

[Statistics screenshot](docs/images/showcase/en/statistics.png) · [Full-resolution MP4](docs/images/showcase/en/statistics.mp4) · [What counts as writing](README.en.md#statistics)

In **Habits**, check off a walk or a field note, follow your streak and expand up to 52 weeks of history. [See the habit tracker](docs/images/showcase/en/habits.png)

## Make it yours

Open **Settings → Smart WorkSpace**. Press `/` and search in English or Chinese, even for options inside a collapsed section. Try a different line width in the chart preview, then open **Modified** to review your changes. You can also adjust startup, the left ribbon, fonts and the accent color.

<details>
<summary>Watch the chart preview change as you adjust the line width</summary>

![Search for chart settings, change the line width, restore it and inspect modified settings.](docs/images/showcase/en/settings.gif)

</details>

[Settings screenshot](docs/images/showcase/en/settings.png) · [Full-resolution MP4](docs/images/showcase/en/settings.mp4) · [Workspace settings](README.en.md#workspace-settings)

## Focus and reminders

Choose the length of each round and break, then keep a horizontal bar, vertical bar or timer bubble on top of your other windows. A session you keep with at least 60 seconds of active focus goes into history. By default, you decide each time whether to **Also add to daily note**. Preview the entry before saving. Interruption details are omitted by default.

<details>
<summary>Earlier Windows demos · Task timer, global shortcut and Smart Focus</summary>

These clips show an earlier interface. Start a Pomodoro from a task and bring the floating timer back by clicking the running timer.

![Open Today and start a Pomodoro from a task.](docs/images/showcase/en/overview.gif)

[Timer screenshot](docs/images/showcase/en/overview.png) · [Full-resolution MP4](docs/images/showcase/en/overview.mp4)

Enable a global shortcut to capture an idea from another app. This recording uses `Ctrl + Alt + Shift + F10`. Saving returns focus to the previous window.

![Open Quick Capture over GitHub, save a thought and find it in Obsidian.](docs/images/showcase/en/capture.gif)

[Quick Capture screenshot](docs/images/showcase/en/capture.png) · [Full-resolution MP4](docs/images/showcase/en/capture.mp4)

**Smart Focus** can interrupt a session if you stay on a blocked app or website past the observation period. This demo uses a mock Zhihu page and a five-second rule.

![Smart Focus watches a blocked website for five seconds and interrupts the timer.](docs/images/showcase/en/focus.gif)

[Smart Focus screenshot](docs/images/showcase/en/focus.png) · [Full-resolution MP4](docs/images/showcase/en/focus.mp4)

</details>

<details>
<summary>Connect your browser or set an email reminder</summary>

For website rules, enable **Smart Focus** under **Pomodoro**. Export the extension from **Browser connection**, load the folder in Chrome or Edge, then compare and confirm the pairing code. The timer and app rules work without the extension.

For an email reminder, configure your SMTP account. Choose the time and recipient, then preview the subject and message. Keep Obsidian and the vault open for delivery. Expired reminders are not resent automatically.

<img src="docs/images/showcase/en/reminders.png" alt="Email reminder settings with a message preview" width="520">

</details>

## Back up your tasks

In 2.2.0, work offline or alternate between two Windows PCs. First back up and upgrade the original vault on its original PC. Install the same build on both computers. Sync the entire hidden `.smart-workspace/` folder, notes and attachments. Keep the JSON and JSON Lines files, manifest and any `history/` folder together. Exclude the plugin folder. Stop editing on one PC and let your sync tool finish on both devices before continuing. An open workspace updates automatically. [Upgrade, sync filters and recovery](README.en.md#backups)

<details>
<summary>What stays on your computer and what is shared</summary>

- Project notes and daily notes are Markdown files in your vault. Task history, project statistics, habits and completed focus sessions travel in `.smart-workspace/`. Timers, device settings and mail credentials stay local.
- Writing statistics start when tracking begins. They count confirmed input in the Markdown editor. You can opt in to counting pasted text. The writing log in `.smart-workspace/` stores dates, relative file paths, deletion flags and counts. The text you type is excluded.
- Desktop features use Windows PowerShell for shortcuts, notifications, app discovery and foreground app detection. During focus, the paired extension reports the active site's domain to the plugin over a local loopback connection. Email reminders go through your configured SMTP provider.

</details>

I'm new to software development and would love to hear how this works in your vault. If something goes wrong, please include your Obsidian version, plugin version and the steps that led to it.

[Report an issue](https://github.com/Winter-Simon/obsidian-smart-workspace/issues) · [Roadmap](https://github.com/Winter-Simon/obsidian-smart-workspace/issues/1) · [Releases](https://github.com/Winter-Simon/obsidian-smart-workspace/releases) · [MIT license](LICENSE)
