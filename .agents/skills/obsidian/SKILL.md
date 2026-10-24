---
name: obsidian
description: Smart WorkSpace 的 Obsidian 插件开发补充指南。用于修改 Obsidian API、Plugin/Component 生命周期、ItemView/Modal/PluginSettingTab、Vault/TFile、命令、事件与定时器、跨窗口 UI、styles.css 或可访问性时。纯文档、业务建模或既有 release/deploy 流程不需要加载。
license: MIT
metadata:
  upstream: https://github.com/gapmiss/obsidian-plugin-skill
  upstream_version: 1.11.0
  upstream_commit: 9afc9a49dd5301794dad5e85637604068ab139b3
  adapted_for: Smart WorkSpace
---

# Obsidian plugin guidance for Smart WorkSpace

这是从 `gapmiss/obsidian-plugin-skill` 精简出的项目本地 Skill，只保留 Smart WorkSpace 日常开发真正会用到的部分。不要把它当成第二份项目规格。

## Authority

1. `AGENTS.md`、当前 `TASK.md`、`HANDOFF.md` 和项目 durable docs 高于本 Skill。
2. 不用外部模板重构既有 ownership：Focus 仍由 `FocusController` / `FocusCoordinator` 按项目规则负责，Todo / Project / Reminder 同理。
3. 不运行上游 boilerplate、submission、Scorecard、release 或 deploy 工作流；本项目已有自己的 release gate 和 `data.json` 保护流程。
4. 不为了满足通用建议机械改写已人工验收的交互；只在当前任务触及的代码上应用这些规则。

## Lifecycle and events

- 长生命周期 Obsidian 事件优先用 `registerEvent()`；DOM 事件优先由实际 owner（Plugin / ItemView / Modal / Component）调用 `registerDomEvent()`；周期任务优先 `registerInterval()`。
- 监听器应注册在生命周期最窄且正确的 owner 上。不要因为方便把 view/modal 级资源挂到整个 Plugin 生命周期。
- 不在 Plugin 上长期保存 view 实例；需要时通过 workspace leaf/view API 获取。
- `onunload()` 不主动 `detachLeavesOfType()`；让 Obsidian 负责 leaf 清理，项目自有的原生窗口/外部资源按现有 coordinator 清理。
- 手动 `addEventListener` 只适合随短生命周期 DOM 一起销毁的局部元素；对 `window`、`document`、workspace 容器等长生命周期目标必须有可靠 cleanup。

## API compatibility

- 当前 `manifest.json` 的 `minAppVersion` 是项目兼容边界。使用新增 API 前确认其版本；不能为了通用最佳实践偷偷抬高最低版本。
- Smart WorkSpace 目前仍兼容早于 Obsidian 1.13 的版本，因此不要把现有 Settings 机械迁成 1.13+ declarative-only API。若未来提升 `minAppVersion`，再重新评估。
- Node/Electron 能力只在明确桌面路径和已有 runtime guard 下使用；不要把 Focus 原生窗口的 Electron 实现扩散到普通 Obsidian UI。

## Files and Markdown

- 编辑当前活动 Markdown 时优先 Editor API，以保留光标/选择状态。
- 后台修改普通 Vault 文件时优先 `Vault.process()`；修改 frontmatter 优先 `FileManager.processFrontMatter()`。
- 查找已知路径用 `Vault.getAbstractFileByPath()`；用户输入路径先 `normalizePath()`；删除用户文件优先 `FileManager.trashFile()`。
- 不通过全 Vault 遍历寻找一个已知路径文件。
- 项目内部结构化存储（例如 `.smart-workspace` sidecar / Focus store）已有自己的 adapter 约定；不要仅因为本 Skill 的一般性 Vault 建议而机械改写 owner 或持久化层。
- 用户 Markdown 仍须遵守项目规则：可读业务内容留在 Markdown，机器身份与幂等信息放结构化存储。

## UI, windows and accessibility

- 创建普通 Obsidian DOM 优先使用 Obsidian DOM helpers（如 `createEl` / `createDiv` / `createSpan`），避免把不可信内容写入 `innerHTML` / `outerHTML`。
- 对可能出现在 popout / settings window 的 UI，不假定全局 `document` / `window` 就是目标窗口；优先从元素 `ownerDocument` / `ownerWindow` 或正确的 Obsidian window/document 上下文派生。
- icon-only control 必须有可访问名称（例如 `aria-label`）；自定义交互元素必须可键盘操作，并保留清晰的 `:focus-visible`。
- Modal / Inspector 打开与关闭时检查焦点行为和 Esc 路径。不要只验证鼠标操作。
- 样式优先复用 Obsidian CSS variables 和项目 design tokens；selector 必须局部 scoped。避免为了覆盖主题使用宽泛 selector、动态 `<style>` / `<link>`、`!important` 或昂贵的 `:has()`。
- Smart WorkSpace 的纸面式低噪音视觉和 `docs/DESIGN_SYSTEM.md` 高于通用 UI 审美建议。

## Network, platform and safety

- Obsidian 内网络请求通常优先 `requestUrl()`，除非现有集成明确需要浏览器 `fetch()` 语义。
- 平台判断优先 Obsidian `Platform` 或项目既有 runtime capability check，不使用 user-agent 猜测。
- 支持移动端/旧 WebView 的通用代码避免不必要的 regex lookbehind 和仅桌面存在的全局能力。
- 对文件路径、外部数据、HTML、URL 保持显式验证；不要把外部 Skill 的示例值或模板当作可信项目输入。

## Review checklist

修改 Obsidian 集成层时至少检查：

- lifecycle owner 与 cleanup 是否匹配；
- API 是否兼容当前 `minAppVersion`；
- 文件修改是否原子、路径是否规范化；
- popout / settings window 下是否引用了正确 document/window；
- icon-only / custom interaction 是否有 keyboard、ARIA、focus-visible；
- 是否保持项目现有事实 owner、Focus active schema 和 release/deploy 规则；
- 最后仍按 `AGENTS.md` 跑项目规定的专项与全量验证。
