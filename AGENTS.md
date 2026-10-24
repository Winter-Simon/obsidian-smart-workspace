# Agent guide for public contributors
This is a Markdown-first Obsidian plugin. Read docs/ARCHITECTURE.md, docs/DECISIONS.md, and docs/engineering/SOURCE_MAP.md as relevant.
One business fact has exactly one owner; the UI projects canonical facts, and the user's Markdown remains human-readable.
FocusController owns Focus sessions. Project Markdown and stable IDs own project tasks. Never replace actual user Vault files to make tests pass.
Keep Electron/OS APIs behind desktop capability checks. Dispose timers, events and windows with their lifecycle owner.
Before submitting changes: npm test; npx tsc --noEmit --skipLibCheck; npm run build; git diff --check.
Do not change Obsidian compatibility boundaries casually. Never delete or overwrite the target plugin data.json.
See .agents/skills/obsidian/SKILL.md for Obsidian-specific guidance; preserve the bundled upstream MIT license.
No private TASK.md, HANDOFF.md or local test-Vault information is present in this repository.
