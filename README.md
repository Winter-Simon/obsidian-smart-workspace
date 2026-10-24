# Smart WorkSpace
A Markdown-first Obsidian plugin for project planning, daily execution, focused work, review, calendar and progress tracking.

Development-stage software. The public candidate is NOT approved for public visibility or stable distribution yet.

## Build
Requirements: Node.js (compatible with the lockfile) and Obsidian 1.7.2+.
Install dependencies using npm ci, then run npm test, npx tsc --noEmit --skipLibCheck, npm run build and npm run package.

## Manual installation
Use a validated release package. Copy main.js, manifest.json, styles.css and the packaged assets folder to <Vault>/.obsidian/plugins/smart-workspace/ and enable the community plugin. Back up the Vault first.
Some native capabilities work only in desktop Obsidian; full cross-platform support is not yet verified.

## Documentation
See docs/USER_GUIDE.md, docs/ARCHITECTURE.md, AGENTS.md, CONTRIBUTING.md, PRIVACY.md, and SECURITY.md.

## License
PROJECT LICENSE PENDING OWNER DECISION. Do not switch this candidate to Public until a project license is selected and other gates pass.
The third-party Obsidian Agent Skill has its own upstream MIT license in .agents/skills/obsidian/LICENSE.
