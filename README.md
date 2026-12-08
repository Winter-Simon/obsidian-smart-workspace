# Smart WorkSpace

Smart WorkSpace 把日记、待办和项目放在同一个 Obsidian 工作台里。工作时闪过的念头可以随手记进日记；排进日历的待办，到了当天就能从任务旁启动番茄钟。当你回到项目时，资料、下一步要做的事和最近的进度都在眼前。

适用于 Windows 桌面版 Obsidian 1.15.1 或更高版本。新插件多有生疏，如有建议欢迎大家多开issues。

[安装插件](https://community.obsidian.md/plugins/smart-workspace-desktop) · [使用指南](https://github.com/Winter-Simon/smart-workspace-public/blob/main/README.zh-CN.md) · [English](https://github.com/Winter-Simon/smart-workspace-public/blob/main/README.en.md)

![今日工作台里的待办列表与任务详情](https://raw.githubusercontent.com/Winter-Simon/smart-workspace-public/main/docs/images/showcase/overview.png)

## Installation and quick start

Smart WorkSpace brings tasks, projects, daily notes and focus sessions into one Obsidian workspace. For manual installation, download `main.js`, `styles.css` and `manifest.json` from the latest release. Place all three files in `.obsidian/plugins/smart-workspace-desktop/` inside your vault, reload Obsidian, then enable Smart WorkSpace under **Settings → Community plugins**.

Open Smart WorkSpace from the command palette. In **Today**, create a task, select its planned date, then open **Calendar** to find it on that day.

## 全局闪念

按下全局快捷键，浮窗打开后就能直接输入。保存后，浮窗收起，焦点回到刚才的窗口。这条记录会写入当天日记的「闪念」段落，段落标题和时间格式都可以调整。

![从桌面唤起闪念，保存到当天日记](https://raw.githubusercontent.com/Winter-Simon/smart-workspace-public/main/docs/images/showcase/capture.png)

## 日历待办

在月历上选一天，右侧就会列出当天的待办和所属项目。点过去的日期可以回看当时的安排，点未来的日期可以查看计划，也可以为待办设置提醒。

![从完整月历放大到有安排的日期与当天待办](https://raw.githubusercontent.com/Winter-Simon/smart-workspace-public/main/docs/images/showcase/calendar.gif)

[查看静态月历](https://raw.githubusercontent.com/Winter-Simon/smart-workspace-public/main/docs/images/showcase/calendar.png)

## 番茄钟与智能专注

点待办旁的播放键开始专注。你可以设定轮数、每轮时长和休息间隔，选择横条、竖条或圆形气泡作为桌面置顶时钟。切到禁止的应用或网站时，计时会中断，气泡会显示触发原因。应用规则可直接配置；网站规则需要配对 Smart Focus 浏览器扩展。

![番茄轮次设置，以及横向、纵向和气泡三种置顶时钟](https://raw.githubusercontent.com/Winter-Simon/smart-workspace-public/main/docs/images/showcase/focus.png)

## 项目与进度

项目待办页左侧可以放参考资料、工作笔记和上次做到哪一步，右侧是待办和任务详情。只想处理任务时，可以收起左栏。项目总览按你选定的待办和数值指标计算进度。

![项目总览，以及项目资料、待办与详情并排的工作区](https://raw.githubusercontent.com/Winter-Simon/smart-workspace-public/main/docs/images/showcase/projects.png)

回看近 30 天的项目数据时，热力图标出哪些天有记录，柱形图方便比较每天的记录量，趋势图则显示这段时间的累计变化。

![同一演示项目近 30 天的热力图、记录柱形图和累计趋势](https://raw.githubusercontent.com/Winter-Simon/smart-workspace-public/main/docs/images/showcase/project-data.png)

## 邮件提醒

给待办选好提醒时间和收件人，发送前可以预览邮件主题和正文。邮件通过你配置的 SMTP 账户发送。要按时发出提醒，请保持 Obsidian 和当前库打开；已过期的提醒不会自动补发。

![待办提醒设置与对应的邮件预览](https://raw.githubusercontent.com/Winter-Simon/smart-workspace-public/main/docs/images/showcase/reminders.png)

## 安装与备份

打开 **设置 → 第三方插件 → 浏览**，搜索 **Smart WorkSpace**，安装并启用。要配置网站规则，请从 **番茄钟 → 浏览器配对** 导出 Smart Focus 扩展，在浏览器中加载后核对配对码。

备份待办时，先关闭 Obsidian，再同时复制整个库（含配置目录）和 `%LOCALAPPDATA%\SmartWorkSpace\SingleMachineTodo`。恢复时使用同一台电脑、同一 Windows 账户和原库路径。

[使用与恢复指南](https://github.com/Winter-Simon/smart-workspace-public/blob/main/README.zh-CN.md) · [版本记录](https://github.com/Winter-Simon/smart-workspace-public/releases) · [开发计划](https://github.com/Winter-Simon/smart-workspace-public/issues/1) · [反馈问题](https://github.com/Winter-Simon/smart-workspace-public/issues) · [MIT 许可证](https://github.com/Winter-Simon/smart-workspace-public/blob/main/LICENSE)
