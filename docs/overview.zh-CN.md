# Smart WorkSpace

Smart WorkSpace 把日记、待办和项目放在同一个 Obsidian 工作台里。工作时闪过的念头可以随手记进日记；排进日历的待办，到了当天就能从任务旁启动番茄钟。当你回到项目时，资料、下一步要做的事和最近的进度都在眼前。

适用于 Windows 桌面版 Obsidian 1.15.1 或更高版本。新插件多有生疏，如有建议欢迎大家多开issues。

[安装插件](https://community.obsidian.md/plugins/smart-workspace-desktop) · [使用指南](../README.zh-CN.md) · [English](../README.md)

![展开今日待办侧栏，从任务启动番茄钟并打开桌面气泡](images/showcase/zh-CN/overview.gif)

[查看今日待办静图](images/showcase/zh-CN/overview.png) · [下载原始分辨率视频](images/showcase/zh-CN/overview.mp4)

## 全局闪念

在命令面板中打开闪念，或先在设置里启用全局快捷键，再按快捷键打开浮窗。首次写入前可预览并确认日记位置、段落和内容。保存后，浮窗收起，焦点回到刚才的窗口。段落标题和时间格式都可以调整。

演示使用的快捷键为 Ctrl + Alt + Shift + F9。

![在 GitHub 页面按下全局快捷键，保存闪念并在 Obsidian 日记中查看记录](images/showcase/zh-CN/capture.gif)

[查看闪念静图](images/showcase/zh-CN/capture.png) · [下载原始分辨率视频](images/showcase/zh-CN/capture.mp4)

## 日历待办

在月历上选一天，右侧就会列出当天的待办和所属项目。点过去的日期可以回看当时的安排，点未来的日期可以查看计划，也可以为待办设置提醒。

![从完整月历点开一天，再切换日期查看右栏安排](images/showcase/zh-CN/calendar.gif)

[查看日历静图](images/showcase/zh-CN/calendar.png) · [下载原始分辨率视频](images/showcase/zh-CN/calendar.mp4)

## 番茄钟与智能专注

点待办旁的播放键开始专注。你可以设定轮数、每轮时长和休息间隔，选择横条、竖条或圆形气泡作为桌面置顶时钟。在全局规则禁止的网站停留时，智能专注先进入观察状态。观察期结束后仍停留在该网站，计时会中断，气泡会显示触发原因。应用规则可直接配置；网站规则需要配对 Smart Focus 浏览器扩展。

保留有效专注满 60 秒的会话后，可在历史中查看。新装默认由你逐次选择是否写入日记，日记默认省略中断信息。

演示在模拟知乎页面上使用 Smart Focus 扩展，启用全局禁止规则，观察期设为 5 秒。

![打开全局规则禁止的网站，智能专注观察五秒后中断计时](images/showcase/zh-CN/focus.gif)

[查看智能专注静图](images/showcase/zh-CN/focus.png) · [下载原始分辨率视频](images/showcase/zh-CN/focus.mp4)

## 项目与进度

项目待办页左侧可以放参考资料、工作笔记和上次做到哪一步，右侧是待办和任务详情。只想处理任务时，可以收起左栏。项目总览按你选定的待办和数值指标计算进度。

![项目资料、待办与详情并排显示的工作区](images/showcase/zh-CN/projects.png)

[查看项目总览](images/showcase/zh-CN/project-overview.png)

回看近 30 天的项目数据时，热力图标出哪些天有记录，柱形图方便比较每天的记录量，趋势图则显示这段时间的累计变化。

![真实项目数据页，展示路线核验点的热力图和记录柱形图](images/showcase/zh-CN/project-data.png)

[查看同一项目的累计趋势实拍](images/showcase/zh-CN/project-trend.png)

## 邮件提醒

给待办选好提醒时间和收件人，发送前可以预览邮件主题和正文。邮件通过你配置的 SMTP 账户发送。要按时发出提醒，请保持 Obsidian 和当前库打开；已过期的提醒不会自动补发。

<img src="images/showcase/zh-CN/reminders.png" alt="待办提醒设置与对应的邮件预览" width="520">

## 规划、习惯与统计

在「规划」里按每天的可用时长安排过期和未排期待办。在「习惯」里打卡，在「统计」里回看待办完成情况和专注时长。

## 安装、浏览器配对与备份

打开 **设置 → 第三方插件 → 浏览**，搜索 **Smart WorkSpace**，安装并启用。要配置网站规则，请从 **番茄钟 → 浏览器配对** 导出 Smart Focus 扩展，在浏览器中加载后核对配对码。

备份待办时，先关闭 Obsidian，再同时复制整个库（含配置目录）和 `%LOCALAPPDATA%\SmartWorkSpace\SingleMachineTodo`。恢复时使用同一台电脑、同一 Windows 账户和原库路径。

[使用与恢复指南](../README.zh-CN.md) · [版本记录](https://github.com/Winter-Simon/smart-workspace/releases) · [开发计划](https://github.com/Winter-Simon/smart-workspace/issues/1) · [反馈问题](https://github.com/Winter-Simon/smart-workspace/issues) · [MIT 许可证](https://github.com/Winter-Simon/smart-workspace/blob/main/LICENSE)
