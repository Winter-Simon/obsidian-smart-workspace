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

在「日程」里选一天，右侧会列出计划在这天做的待办和所属项目。滚动可以连续跨月，也可以只看重点事项或显示关键事件。切到「回顾」，已完成待办按本地完成日展示，没有排期的也包含在内。

![从完整月历点开一天，再切换日期查看右栏安排](images/showcase/zh-CN/calendar.gif)

[查看日历静图](images/showcase/zh-CN/calendar.png) · [下载原始分辨率视频](images/showcase/zh-CN/calendar.mp4)

## 番茄钟与智能专注

点待办旁的播放键开始专注。你可以设定轮数、每轮时长和休息间隔，选择横条、竖条或圆形气泡作为桌面置顶时钟。在全局规则禁止的网站停留时，智能专注先进入观察状态。观察期结束后仍停留在该网站，计时会中断，气泡会显示触发原因。应用规则可直接配置；网站规则需要配对 Smart Focus 浏览器扩展。

保留有效专注满 60 秒的会话后，可在历史中查看。新装默认由你逐次选择是否写入日记，日记默认省略中断信息。

演示在模拟知乎页面上使用 Smart Focus 扩展，启用全局禁止规则，观察期设为 5 秒。

![打开全局规则禁止的网站，智能专注观察五秒后中断计时](images/showcase/zh-CN/focus.gif)

[查看智能专注静图](images/showcase/zh-CN/focus.png) · [下载原始分辨率视频](images/showcase/zh-CN/focus.mp4)

## 项目与进度

点项目标题或卡片进入项目。执行页左侧默认显示主笔记，可直接编辑正文，在「···」菜单中切换、关联、新建或更换附加笔记。右侧是待办和任务详情。题头铅笔打开「编辑项目」，集中调整名称、封面、类型、日期与进度构成。每个项目按自身的待办和指标独立计算进度、校验结项。旧双链、文件夹层级和历史属性均原样保留。

![项目资料、待办与详情并排显示的工作区](images/showcase/zh-CN/projects.png)

[查看项目总览](images/showcase/zh-CN/project-overview.png)

回看近 30 天的项目数据时，热力图标出哪些天有记录，柱形图方便比较每天的记录量，趋势图则显示这段时间的累计变化。

![真实项目数据页，展示路线核验点的热力图和记录柱形图](images/showcase/zh-CN/project-data.png)

[查看同一项目的累计趋势实拍](images/showcase/zh-CN/project-trend.png)

## 邮件提醒

给待办选好提醒时间和收件人，发送前可以预览邮件主题和正文。邮件通过你配置的 SMTP 账户发送。要按时发出提醒，请保持 Obsidian 和当前库打开；已过期的提醒不会自动补发。

<img src="images/showcase/zh-CN/reminders.png" alt="待办提醒设置与对应的邮件预览" width="520">

## 规划、习惯与统计

在「规划」里把待办拖入等宽日期列，按每天的可用时长安排任务。点击分隔线中间的箭头可收起或展开「待安排」，收起时仍可将任务拖到箭头上取消排期。双击卡片标题或空白处可以原位改名。「习惯」显示今日达标数、连续记录和近 52 周的打卡热力图。

「统计」可以按自选日期对照待办完成量、有效专注时长和笔记输入。拖选日期可缩小区间，「查看明细」会在趋势下方展开完整列表。笔记统计从启用采集时开始，默认只计能确认的直接输入。库内的 `.smart-workspace/writing.json` 保留日期、文件路径、删除标记和字数，不保存输入正文。[了解统计规则](../README.zh-CN.md#习惯与统计)

## 工作台设置

打开 **设置 → Smart WorkSpace** 可调整语言、启动、左侧工具栏和主题色。在设置页内按 `/` 搜索，或点击「已修改」核对与默认值不同的项目。目录、规则和授权需要在对应入口管理。[查看八个功能入口](../README.zh-CN.md#工作台设置)

## 安装、浏览器配对与备份

打开 **设置 → 第三方插件 → 浏览**，搜索 **Smart WorkSpace**，安装并启用。要配置网站规则，请在 **番茄钟** 打开「智能专注」，从 **浏览器连接** 导出 Smart Focus 扩展，在浏览器中加载后核对配对码。

备份待办时，先关闭 Obsidian，再同时复制整个库（含配置目录）和 `%LOCALAPPDATA%\SmartWorkSpace\SingleMachineTodo`。恢复时使用同一台电脑、同一 Windows 账户和原库路径。

[使用与恢复指南](../README.zh-CN.md) · [版本记录](https://github.com/Winter-Simon/smart-workspace/releases) · [开发计划](https://github.com/Winter-Simon/smart-workspace/issues/1) · [反馈问题](https://github.com/Winter-Simon/smart-workspace/issues) · [MIT 许可证](https://github.com/Winter-Simon/smart-workspace/blob/main/LICENSE)
