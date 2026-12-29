# Smart WorkSpace

[English overview and demos](README.md) · [简体中文](README.zh-CN.md)

## First use

Open **Smart WorkSpace** from the command palette or the left ribbon. A new installation keeps your existing tabs open. It uses Simplified Chinese or English based on Obsidian’s language. You can change the language, startup behavior and global shortcuts in settings.

In **Settings → Smart WorkSpace**, select **简体中文** or **English** under **Language**, or use the left and right arrow keys. Reload the plugin or restart Obsidian to apply the change.

The settings home page also controls startup behavior, the left ribbon and the accent color. The ribbon starts with one Home icon. Show all pages, choose individual pages or hide the shortcuts. Use **Appearance & layout → Navigation order** to reorder the page menu.

1. Add a task in **Today** to schedule it today. Leave a task unscheduled and drag it to a date in **Planner** when you are ready.
2. Press play beside a task. Click the running or paused timer to bring the same timer window back.
3. Keep a session with at least 60 seconds of active focus to save it to history. Add a reflection there, or select **Also add to daily note** and review the destination, heading and text before confirming.
4. Open the daily review. Expand a completed task to see that day's individual sessions and reflections. Select its title to return to the task.

## Workspace settings

Press `/` inside the settings page to search in English or Chinese. Press Enter to open the first result and Esc to go back one level. If a control depends on a feature that is off, search takes you to that prerequisite. **Modified** shows differences from the defaults. Confirm before resetting one setting, a group or all eligible preferences. Folder bindings, permissions, external connections, contacts, rule libraries and records are preserved.

- **Tasks & reminders** covers notifications and email. Enable email and select a provider. Choosing **Custom SMTP** opens the connection fields. Verify the sending account before editing recipients and templates.
- **Calendar & planning** controls event colors, review filters, column width and daily capacity.
- **Projects** includes note folders and the project overview layout. In Cards, turn off automatic columns to choose two to six columns. Narrow panes use fewer columns until space is available again.
- **Habits** controls backfilling. **Pomodoro** covers journal entries, shortcuts and timer appearance. Enable Smart Focus for app and website rules and **Browser connection**.
- **Quick Capture** has its own shortcut, heading and time style. Use **Data & backups** for the shared daily note location, templates and note statistics. Changing the folder requires confirmation before writing and leaves existing notes in place.

In **Appearance and layout**, choose fonts for the workspace, titles, wordmark and numbers. Leave the workspace font blank to follow the Obsidian interface. A custom font also applies to tooltips and dialogs, with system fonts filling in missing characters. Blank title, wordmark and number fields use the workspace font.

Workspace scrollbars are hidden by default. You can still scroll with a mouse wheel, trackpad or keyboard. Turn on **Appearance and layout → Show scrollbars** to drag the scrollbars in long lists and the planner. This setting leaves the Obsidian editor and other plugins unchanged.

## Calendar and habits

**Schedule** keeps tasks on their planned dates. The month covering the most visible space determines the heading and date colors. **Review** shows completed tasks on their actual local completion dates, including tasks with no scheduled date. Check the selected categories to see which tasks are included. The optional unfinished layer uses planned dates. Double-click a task title or an unused area on the card to rename it. Enter saves and Esc cancels.

In **Habits**, the header counts today's completed and scheduled habits even while viewing another week. Streaks skip days off. The expandable heatmap shows the daily check-in rate for up to 52 weeks.

## Statistics

Choose **Tasks**, **Focus** or **Notes** without losing your date range. Drag to select a range. The arrow beside the dates in the header restores the previous multi-day range. **View details** opens the full list below the trend. Select a day to see its total and records. Select the date range on the left of the details header to return to your place in the list. **Hide details** on the right closes the list.

Open the date menu to select this week, the last 30 days, this month, last month, the last 90 days or this year. Under **Custom dates**, select a start and end date, then choose **Apply**. You can cross month and year boundaries or select the same day twice. Cancel keeps the current range.

All three metrics share the chart type. The chart adapts to the panel height. Opening details extends the page below the chart without shrinking it. The line chart omits dots for consecutive zeros and shows fewer dots in tight spaces. Hover to read any data point. In **Appearance & layout → Advanced settings → Statistics chart appearance**, adjust line width, outer diameter and ring thickness. The preview magnifies the dot 4× and labels its actual inner diameter. Reset here only affects these three settings.

The menu controls chart type, previous-period comparison, average line and year heatmap. Averages include covered days with no activity. **Daily high** shows the largest value on any one day in the selected period, even when the chart groups daily averages by week, month or year.

**Notes** counts confirmed input in the vault's Markdown editor from the first day tracking starts. Earlier days are marked as untracked. Composing text counts once on commit. Replacements count new input. Deleting text does not reduce the count. Whitespace, undo, redo and unverified or external edits are excluded. Editors or input methods that omit input signals can undercount. **Notes edited** counts unique files across the range and averages daily unique files.

**Data & backups → Include pasted text** records pasted characters only while enabled. Turning it off excludes past paste counts from the display without erasing them. The writing log in `.smart-workspace/portable` contains the start date, relative file paths, deletion flags and daily counts, without any typed text. Renames update paths and deleted files retain their totals. This is separate from optional local activity logging.

## Daily notes

Quick Capture and Focus share a confirmed folder and filename, with separate headings. You can use Obsidian's daily notes configuration, choose a folder, or explicitly select the vault root. Skipping the Quick Capture preview keeps the draft. Focus entries use the session's start date. The daily review splits active time across dates.

Under **Pomodoro**, **Write to daily notes** defaults to **Choose each time**. You can also select **Never** or enable automatic entries after confirming the destination. Select **Skip this time** for an exception. Expand **Journal details** to preview the entry. Interruption details are omitted by default. Include the total or individual interruptions, or exclude interrupted sessions from automatic entries.

## Projects

In the **Featured** layout, open **Featured projects** from **Project settings** in the header or **Projects** in workspace settings. The default **Due soon first** highlights up to two active projects due today or in the next three days. Choose **Custom** to select one to four open projects, including overdue projects and those without a due date. Drag items or use the arrows to reorder them and save. You can also drag featured cards directly in the overview. Switching back to automatic selection keeps your custom list.

Completed, cancelled, archived and deleted projects leave the featured area. Searches and filters preserve your chosen order. Each project appears once. The rest appear under **Up next**, **Overdue**, and **No due date**. Open **In progress** in the header to filter for projects due soon or overdue. Press `/` to search and `Esc` to clear and close the search.

Use **Project settings** in the header or **Projects → Project overview layout** in workspace settings to switch to **Cards** or **Project list**. Both controls use the same preference. Cards support automatic sizing or 2–6 columns, with fewer columns in narrow panes. Click a list heading again to reverse the sort order. Compact spacing, date display and long ID visibility are saved locally for this vault and leave project names and dates unchanged.

Click a title or an empty part of a card or row to enter the project. Use the pencil in the header to **Edit project**. Change its name, cover, type or dates, or expand **Progress rules** to choose tasks, metrics, weights and completion requirements. Record values and review trends in **Data**. Renaming keeps the project ID, folder and other files in place.

Each project tracks its own progress, tasks and completion requirements. Folder nesting, links and historical properties are preserved and do not group projects. Archiving, deleting and restoring affect only the selected project. Tasks still support subtasks.

Edit the main note directly in the left pane. Open the displayed note in a new tab with the external link icon. Use **More** to switch notes, link a note or create one. Replacing the link preserves both notes.

A new project starts with a single Markdown note. Its description goes in the body. Create an additional note when you need one and confirm its filename first. Existing notes and links keep their original names when you change languages.

## Backups

### Switch between Windows computers

**Edit on only one computer at a time.** Install the same build with `.smart-workspace/portable` support on both PCs. Check the build source, as a preview and an older build can share a version number.

1. On the original PC, close Obsidian and back up the entire vault, including hidden files, settings and the old plugin. Save a matching copy of `%LOCALAPPDATA%\SmartWorkSpace\SingleMachineTodo`. Upgrade under the original Windows account at the original vault path. The first successful verification creates `.smart-workspace/portable/` in the vault and preserves the old files.
2. Save edits, finish timers and open **Settings → Data & backups → Check local sync files**. Note the workspace ID and revision. Close Obsidian for an external sync tool, or choose **Pause writes for sync** to let an in-app sync plugin keep running. The same revision stays paused on this device after restart. Some tools miss changes to hidden files. Run a manual sync and verify the transfer before switching.
3. Transfer all of `.smart-workspace/portable/`, including `manifest.json` and every `part-*.sws`, along with your project notes, daily notes, templates and attachments at their original relative paths. Allow traversal of the hidden `.smart-workspace/` folder and sync only its `portable/` subtree. Make files available offline. Markdown alone is insufficient. A normal folder copy works too.
4. After transfer, open the receiving vault. A complete workspace loads automatically. If the app is already waiting, choose **Check again**. Only choose **Create a new workspace** for a genuinely new vault. Compare the two workspace IDs and handoff revisions and check unresolved files before editing. Reverse the steps to switch back. Local verification cannot tell whether the cloud has newer files.

**If you used a previous trial**, finish transferring the same revision to both devices. Stop editing, pause sync and back up each vault and its local `%LOCALAPPDATA%\SmartWorkSpace\PortableV1` profile. Upgrade both PCs separately. After verification the plugin moves the existing `SW-Sync/` folder to `.smart-workspace/portable/` with the same workspace ID and history. On a paused device, choose **Check again** once the other device has stopped editing. Compare revisions and update filters before resuming sync. If both folders are present, writes stop. Back them up separately for review. Avoid overwriting either folder or writing with the old build.

### Data and recovery

The folder contains task history, order and recurrence, project data and statistics, habits, completed focus sessions and corrections, writing counts, thought links, reminder overrides and delivery receipts. Treat it as private. It may contain task text and recipient addresses. Notes and attachments stay in the vault. Restore missing originals at their relative paths. Timers, shortcuts, display preferences, mail settings and credentials stay local. Configure email separately on each device. The receiving PC needs no copied device identity, confirmation records or `.obsidian` folder.

If files are missing, mixed, damaged, older, conflicting or from different histories, stop editing and preserve both copies. **Workspace recovery and read-only history** shows available history. **Save verified local copy** exports the last verified business folder when available. Back up notes and attachments separately. Retry after the complete matching revision or a verified successor arrives. Review divergent versions manually. Never splice segments or pick a winner by file date.

For routine backups, stop writes and copy the complete vault. Back up `%LOCALAPPDATA%\SmartWorkSpace\PortableV1` separately to retain device settings and recovery data. Keep that location out of cross-device sync. An older plugin cannot read changes made after upgrade. To roll back, save the current vault and recovery data first, pause sync and restore the pre-upgrade plugin, complete vault and matching `SingleMachineTodo` backup together on the original PC, account and path.
