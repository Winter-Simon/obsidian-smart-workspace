# Source Map

> Use this before broad repository search. Open only the owner files needed by the task.

## App shell / navigation
- `src/main.ts` — plugin lifecycle, global state, write orchestration, commands, refresh entrypoints
- `src/render/homepage.ts` — route/page rendering and module refresh
- `src/render/header.ts` — persistent header/navigation
- `src/data/navigation.ts` — navigation helpers
- `src/data/route-loader-plan.ts` — route-specific load plan
- `src/data/refresh-coordinator.ts` — refresh coordination

## Today / Todo
- `src/render/modules/todos.ts`
- `src/data/daily-tasks.ts`
- `src/data/todo-*`
- `src/data/today-*`
- `src/render/todo-motion.ts`
- `src/render/queue-live-drag.ts`

## Quick Capture / reminder
- `src/actions/focused-flashnote-capture.ts` — Windows helper/controller
- `src/actions/global-flashnote-shortcut.ts`
- `src/data/flashnote-pending.ts`
- `src/data/flashnote-inline-capture.ts`
- `src/data/quick-capture.ts`
- `src/data/diary-capture.ts`
- `src/actions/notifications.ts`
- `src/actions/reminders.ts`

## Calendar
- `src/render/calendar.ts` — Month/Week/List presentation
- `src/data/calendar.ts` — view types/date geometry/presentation helpers
- `src/data/calendar-index.ts` — indexed date summary
- `src/data/calendar-mutation.ts` — canonical mutations
- `src/data/calendar-note.ts`
- `src/data/calendar-menu.ts`
- `src/data/week-overview.ts`

## Journal / Daily state
- `src/data/diary.ts`
- `src/data/diary-index.ts`
- `src/data/diary-editor.ts`
- `src/data/daily-sidecar.ts`
- `src/data/daily-sidecar-migration.ts`
- `src/data/close-day.ts`
- `src/data/temporary-drafts.ts`

## Project
- `src/render/projects.ts`
- `src/render/dossier.ts`
- `src/data/project-*`
- `src/actions/project-close-modal.ts`
- `src/actions/project-review-modal.ts`

## Review
- `src/render/review.ts`
- `src/data/project-review.ts`
- `src/data/decisions.ts`
- `src/actions/project-review-modal.ts`

## Statistics
- `src/render/statistics.ts`
- `src/render/statistics-tooltip.ts`
- `src/data/statistics.ts`
- `src/data/statistics-history.ts`

## Achievements
- `src/data/achievement-service.ts`
- `src/data/achievement-source.ts`
- `src/feedback/achievements/*`
- `src/render/journey.ts`
- `src/render/achievement-*`

## Settings
- `src/settings/model.ts` — schema/default/migrations
- `src/settings/presentation.ts`
- `src/settings/tab.ts`
- `src/settings.ts`

## Styling
- `styles.css` — Obsidian DOM surfaces
- WPF styling lives in the Quick Capture helper script owner, not `styles.css`.
