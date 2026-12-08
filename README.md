# Smart WorkSpace

在 Windows 的 Obsidian 里，随手记下闪念，把待办排进日历，再从任务旁启动番茄钟。回到项目时，资料、下一步要做的事和最近的进度都在眼前。

[安装插件](https://community.obsidian.md/plugins/smart-workspace-desktop) · [使用指南](https://github.com/Winter-Simon/smart-workspace-public/blob/main/README.zh-CN.md) · [English](https://github.com/Winter-Simon/smart-workspace-public/blob/main/README.en.md)

![今日工作台里的待办列表与任务详情](https://raw.githubusercontent.com/Winter-Simon/smart-workspace-public/main/docs/images/showcase/overview.png)

## 全局闪念

按下 `Alt+Q`，写下刚想到的一句话。保存后，它就出现在当天日记的「闪念」段落里。

![从桌面唤起闪念，保存到当天日记](https://raw.githubusercontent.com/Winter-Simon/smart-workspace-public/main/docs/images/showcase/capture.png)

## 日历待办

先看整月的安排，再点进某一天，查看当天的待办和所属项目。

![从完整月历放大到有安排的日期与当天待办](https://raw.githubusercontent.com/Winter-Simon/smart-workspace-public/main/docs/images/showcase/calendar.gif)

[查看静态月历](https://raw.githubusercontent.com/Winter-Simon/smart-workspace-public/main/docs/images/showcase/calendar.png)

## 番茄钟与智能专注

设好每轮专注和休息时长，让倒计时以横条、竖条或圆形气泡置顶。启用智能专注后，离开任务允许的范围会中断计时，回来后继续。

![番茄轮次设置，以及横向、纵向和气泡三种置顶时钟](https://raw.githubusercontent.com/Winter-Simon/smart-workspace-public/main/docs/images/showcase/focus.png)

## 项目与进度

从项目总览进入一个项目。左侧留着项目资料，中间列出待办，右侧展开选中任务的详情。

![项目总览，以及项目资料、待办与详情并排的工作区](https://raw.githubusercontent.com/Winter-Simon/smart-workspace-public/main/docs/images/showcase/projects.png)

回看近 30 天，用热力图找出活跃的日子，用柱形图比较每天的记录，再看累计趋势。

![同一演示项目近 30 天的热力图、记录柱形图和累计趋势](https://raw.githubusercontent.com/Winter-Simon/smart-workspace-public/main/docs/images/showcase/project-data.png)

## 邮件提醒

给待办设定提醒时间和收件人，发送前可以预览主题和正文。邮件通过你配置的 SMTP 账户发送。

![待办提醒设置与对应的邮件预览](https://raw.githubusercontent.com/Winter-Simon/smart-workspace-public/main/docs/images/showcase/reminders.png)

以上画面来自独立演示库，使用示例数据，包含下一版的界面样式。

## 安装与备份

在 Windows 桌面版 Obsidian 1.15.1 或更高版本中，打开 **设置 → 第三方插件 → 浏览**，搜索 **Smart WorkSpace**，安装并启用。浏览器网站识别需要另装 Smart Focus 扩展，可在[发行页面](https://github.com/Winter-Simon/smart-workspace-public/releases/latest)下载对应版本。

备份待办时，先关闭 Obsidian，再同时复制整个库（含配置目录）和 `%LOCALAPPDATA%\SmartWorkSpace\SingleMachineTodo`。恢复时使用同一台电脑、同一 Windows 账户和原库路径。

[使用与恢复指南](https://github.com/Winter-Simon/smart-workspace-public/blob/main/README.zh-CN.md) · [版本记录](https://github.com/Winter-Simon/smart-workspace-public/releases) · [反馈问题](https://github.com/Winter-Simon/smart-workspace-public/issues) · [MIT 许可证](https://github.com/Winter-Simon/smart-workspace-public/blob/main/LICENSE)
