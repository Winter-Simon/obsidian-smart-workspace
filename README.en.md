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

**Data & backups → Include pasted text** records pasted characters only while enabled. Turning it off excludes past paste counts from the display without erasing them. The writing log in `.smart-workspace/` contains the start date, relative file paths, deletion flags and daily counts, without any typed text. Renames update paths and deleted files retain their totals. This is separate from optional local activity logging.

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

### Optional asynchronous editing in 2.2.1

The Windows preview keeps sequential editing as the default. Try this option on a copy first.

1. Stop editing and end running timers. Back up each vault and its local plugin directory separately. Preserve and reconcile any edits unique to either PC before starting. Install the same build on every PC, including those running an earlier 2.2.1 preview. Finish the last sequential transfer on previously used PCs. Open them one at a time, verify the latest edit in SW, then close them.
2. Use one two-way file sync tool. By default, include all of `.smart-workspace/`, including `.smart-workspace/async/`. If your service skips hidden folders, choose **Standard folder** when starting and sync `Smart Workspace Sync/` in the vault root with all its JSON files. For Obsidian Sync use this option, enable syncing all other file types on each PC, and restart. Keep the original `.smart-workspace/`. Exclude `.obsidian/plugins/smart-workspace-desktop/` or its equivalent in a custom configuration directory. Sync notes and attachments as usual.
3. Start once on the PC with the complete workspace. For a brand-new vault, choose **Create a workspace** first. Open **Workspace sync and devices** from the command palette or data and backup settings. Choose **Start asynchronous editing**, copy the handoff code and restart Obsidian.
4. On each other PC, choose **Join an existing workspace**, enter the 12-character code, confirm and click **Verify and join**. You can enter the code early. Leave the dialog open to join automatically when the files arrive. Until saving begins, closing the dialog, changing the code or clearing the checkbox cancels the attempt. Once saving starts, joining continues even if the dialog closes. SW checks two-way transfer automatically without creating test tasks.
5. Enrolled PCs can edit offline. **Two-way transfer verified** means receipts have traveled in both directions. **In sync folder** means local files are ready for transfer. **Received by known devices** reflects their acknowledgments of your changes. Click the status bar to review competing values or leave them for later. Your note sync tool handles Markdown conflicts. Only the initiating PC sends enabled email reminders.
6. For persistent gaps, check the filters and open **Recovery and retransmission** on a PC with the full history. Save a recovery export outside the vault and follow `RECOVERY.txt` in a separate empty vault. Back up notes, attachments and local settings separately. Keep all devices on the same build. To revert, restore the full pre-activation backup, including the matching local profile.

Undoing a deletion preserves edits from the other PC. If moving a task leaves the reminder date unclear, SW pauses that reminder until you choose a date. Habit check-ins keep the goal and unit used when recorded. You can still export while a writing history conflict is open. If the export includes `PENDING-WRITING.json`, keep it separately. Resolve ownership on the original PC and export again to include the staged counts in the verified history.

Both locations stay out of the Obsidian file explorer by default. For a standard folder, open **Workspace sync and devices** and select **Show the sync folder in the file explorer on this PC** to see it. The choice affects only this PC. Existing workspaces keep their original location. Do not move or duplicate the folder.

SW packs changes automatically and keeps the smaller files. After all known PCs verify and retain replacements, you can remove the old files under **Recovery and retransmission**. Your sync service may ask you to confirm deletion. Keeping the files also works.

### Switch between Windows computers in sequential mode

**In 2.2.0 and in 2.2.1 sequential mode, use the same build on both computers and edit on one at a time.** You can work offline. Save, end any running timer and stop editing. Wait for your file sync tool to finish both uploading and downloading before continuing on the other PC. An open workspace updates automatically. Smart WorkSpace checks local files and cannot see whether the cloud holds a newer copy.

### First upgrade and sync filters

1. Pause file sync, close Obsidian and back up the entire vault, including hidden files and the installed plugin. For a 2.1.1 or single-computer 2.1.2 vault, include the matching `%LOCALAPPDATA%\SmartWorkSpace\SingleMachineTodo` folder. For earlier trial builds also save each PC’s `%LOCALAPPDATA%\SmartWorkSpace\PortableV1` folder.
2. Upgrade under the original Windows account at the original vault path. Smart WorkSpace verifies the old data and keeps the original directory and configuration under the plugin’s `local/` folder. If both PCs ran a trial, bring both copies to the same revision and back up each one. Install the same new plugin on both. Open the original vault first and let it finish upgrading. Open the receiving vault only after all the upgraded files have arrived. Preserve each original if the histories disagree.
3. After upgrading, allow hidden files and include the **whole** `.smart-workspace/` folder, notes, projects, daily notes, templates and attachments. Remove any trial filter that included only a subfolder. Exclude `.obsidian/plugins/smart-workspace-desktop/`. An existing exclusion for `.obsidian/` already covers it. Keep files available offline. A folder copy preserving the relative paths works too.
4. Install the same build on the receiving PC. If you see the welcome screen before your files arrive, select **Join an existing workspace** and wait until the entire folder arrives. Sequential mode needs no handoff code. Even a single task edit needs the hidden folder to sync.

### Data and recovery

The hidden folder contains tasks, order, schedules, recurrence, project records and statistics, habits, completed focus sessions and corrections, writing counts, shared paths, reminder overrides and delivery receipts. Protect it like your vault. It may contain task text and recipient addresses. The folder uses plain UTF-8 JSON and JSON Lines. Checking and unchecking a task both save changes. SW keeps a snapshot in `todos.json` and recent changes in `todos.jsonl`. After 14 full calendar days, completed tasks and their subtasks can move together into a file such as `history/todos-2023.json` at the next consolidation. Large years can split by quarter or month. Calendar views and totals reflect later edits immediately. The local history index is rebuilt when needed. Daily data is consolidated too. Project readings and corrections, focus sessions and habit check-ins remain available. Habits and writing counts use `habits.json` and `writing.json`. Older records may move to `history/` as the collection grows. Keep the whole folder including `manifest.json` together. Manual edits invalidate the integrity checks.

Earlier trial `.sws` files are verified, converted and retained locally for recovery. Pause sync on both computers during conversion. Resume folder sync after both upgrades. Keep older trial builds away from the upgraded workspace. When older trial volumes are retired, the sync tool may ask you to confirm deletions. Keep both backups and verify the new snapshot and the listed paths. If unsure, preserve the originals. Never clear the entire `history/` folder.

Project text, progress weights and completion requirements stay in Markdown. Restore missing notes, covers or attachments at their original relative paths. The plugin’s `data.json` holds local preferences. Its `local/` directory stores device state, active timers, draft captures, activity logs and recovery copies. Configure email and shortcuts separately on each device.

If a transfer stops, keep your drafts. The workspace recovers automatically when the files arrive. If it reports an older version, damage or divergent histories, stop editing and preserve both copies. The affected view offers local history and, when available, **Save a local copy**. Move a copy outside the vault for safekeeping. Review divergent edits manually.

Continuous typing saves counts locally at short intervals. A pause, a window switch or quitting publishes the latest counts to the workspace. In sequential mode, let the final save and transfer finish before switching computers.

A long-offline device can fall outside the verified history window. Keep both copies, review any differences and receive the verified current version into a fresh vault.

Make independent backups while the vault is idle, especially before reinstalling or removing the plugin. Deletions can sync too. To roll back, save the newer vault and local data separately first. Pause sync, close Obsidian and restore the pre-upgrade vault, plugin and matching Windows records together on the original PC, account and path. The old build sees only the data saved at the time of that backup.
