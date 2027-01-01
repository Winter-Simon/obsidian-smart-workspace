# Smart WorkSpace

把项目笔记、待办和日历放在同一个 Obsidian 工作台里。点待办旁的播放键就能开始专注，临时想到的事可以随手记进日记。到了周末，再看看这周做了什么。

**Windows 桌面版 · Obsidian 1.15.1 及以上**  |  [插件安装页](https://community.obsidian.md/plugins/smart-workspace-desktop) · [最新发行版](https://github.com/Winter-Simon/obsidian-smart-workspace/releases/latest) · [使用指南](../README.zh-CN.md) · [English](../README.md)

[**2.2.0 更新**](https://github.com/Winter-Simon/obsidian-smart-workspace/releases/tag/2.2.0) · 用图表查看项目进度，在两台 Windows 电脑上接续工作。[升级前先备份原库和本机记录](../README.zh-CN.md#数据与备份)。每次只在一台电脑上编辑，等两端同步完成再换机。

**2.2.1 候选版**沿用顺序编辑。可在「工作台同步与设备」主动开启异步编辑，已接入的电脑能先改，再核对其他电脑发来的修改。[开启、接入与恢复](async-sync.zh-CN.md)

## 实机体验

走白榆桥的无障碍路线，要多花几分钟？打开「城市散步地图」，左边是路线笔记，中间的待办按日期排好。点开「复核白榆桥无障碍绕行」，右边就能看到这次要记下的坡度和绕行时间。

![Obsidian 中的城市散步地图项目，从路线笔记和待办切换到 30 天路线核验数据，再回到项目总览。](images/showcase/zh-CN/projects.gif)

[项目执行页](images/showcase/zh-CN/projects.png) · [项目总览](images/showcase/zh-CN/project-overview.png) · [每日核验记录](images/showcase/zh-CN/project-data.png) · [累计趋势](images/showcase/zh-CN/project-trend.png) · [原始分辨率 MP4](images/showcase/zh-CN/projects.mp4)

这六段演示使用示例库和 Smart WorkSpace 2.1.0，在 Windows 版 Obsidian 中录制。

[开始使用](#开始使用) · [规划路线](#规划下一次散步) · [日历回顾](#对照计划和实际完成情况) · [闪念日记](#把想法记进当天日记) · [查看统计](#从趋势图找到当天写过的笔记) · [个性设置](#按习惯调整工作台) · [完整备份](#备份待办)

## 开始使用

1. 在 Obsidian 中打开 **设置 → 第三方插件 → 浏览**，搜索 **Smart WorkSpace**，然后安装并启用。
2. 从命令面板运行 **打开 Smart WorkSpace**，或点左侧的主页图标。原来打开的笔记会保留。
3. 在 **今日** 新建一项待办，点旁边的播放键启动番茄钟。日期还没定的事先记在 **待办**，再到 **规划** 排期。

[看今日工作台](images/showcase/zh-CN/today.png) · [首次使用说明](../README.zh-CN.md#从本周计划到完成一项任务)

<details>
<summary>手动安装或更新</summary>

从 [最新发行版](https://github.com/Winter-Simon/obsidian-smart-workspace/releases/latest) 下载 `main.js`、`styles.css` 和 `manifest.json`。关闭 Obsidian 后，将三个文件放入库内的 `.obsidian/plugins/smart-workspace-desktop/`。更新时替换这三个程序文件，保留原有设置和数据。重新打开 Obsidian 并启用插件。

</details>

## 规划下一次散步

从 **待安排** 把「标出沿河长椅」拖到明天。每项待办的预估时长会计入当天工作量。收起待安排栏，再到 **日历** 查看明天的安排。计划变化时，可以把任务拖到其他日期，或拖到分隔线箭头上取消排期。

![把「标出沿河长椅」拖到明天，收起待安排栏，再到日历查看。](images/showcase/zh-CN/planner.gif)

[规划界面](images/showcase/zh-CN/planner.png) · [原始分辨率 MP4](images/showcase/zh-CN/planner.mp4)

<details>
<summary>项目笔记和待办放在一起</summary>

进入项目后，可以直接编辑左侧的 Markdown 主笔记。点击预览里的内链，可在新标签页打开笔记、标题或段落。网页链接会在浏览器里打开。点「···」可关联一篇已有笔记，或新建一篇附加笔记。更换关联时，两篇笔记的正文都会保留。收起左栏后，右侧任务列表有更多空间。

项目总览可以优先显示临期项目，也能手选一至四个重点项目，或切换到卡片和清单布局。点击页头的铅笔，在「进度构成」里选择参与计算的待办与指标。切到「数据」，对照每天核验了几处路标，以及 30 天内累计核验了多少处。[项目总览](../README.zh-CN.md#项目总览) · [项目笔记](../README.zh-CN.md#项目笔记)

</details>

## 对照计划和实际完成情况

右键点击日期可以打开新建待办窗口，也可以直接在日历右栏输入待办并按回车。提交后，新任务会出现在当天列表顶部。

在 **日程** 选一个日期查看当天计划的待办和关键事件。切到 **回顾**，按实际完成日期查看做完的事。例如，周一安排、周二完成的待办会出现在周二的回顾里。没有排期的待办也会统计。

![先在日程点选月历中的一天，切换到回顾，再回到日程列表。](images/showcase/zh-CN/calendar.gif)

[日历界面](images/showcase/zh-CN/calendar.png) · [原始分辨率 MP4](images/showcase/zh-CN/calendar.mp4) · [日程与回顾](../README.zh-CN.md#日程与回顾)

## 把想法记进当天日记

> 在白榆桥的绕行说明旁加一张坡道照片。

从命令面板打开 **闪念**。首次写入前，核对文件、标题和内容。选 **确认并写入**，再到当天日记查看新的一行。**跳过本次** 会保留草稿。也可以在设置里改快捷键、标题和时间格式。

![输入坡道照片的提醒，预览写入位置，然后在当天 Markdown 日记里查看记录。](images/showcase/zh-CN/journal.gif)

[写入预览](images/showcase/zh-CN/preview.png) · [原始分辨率 MP4](images/showcase/zh-CN/journal.mp4) · [日记设置](../README.zh-CN.md#工作台设置)

## 从趋势图找到当天写过的笔记

同一日期范围内可以切换 **待办**、**专注** 和 **笔记**。实录中，先在近 30 天的字数趋势上拖选十天，再点 **查看明细** 展开六篇笔记，最后恢复整个区间。

![在字数趋势上选中十天，查看对应的笔记明细，再恢复三十天范围。](images/showcase/zh-CN/statistics.gif)

[统计界面](images/showcase/zh-CN/statistics.png) · [原始分辨率 MP4](images/showcase/zh-CN/statistics.mp4) · [统计规则](../README.zh-CN.md#习惯与统计)

在 **习惯** 里给「出门散步」打卡，查看连续天数，还能展开近 52 周的记录。[习惯页面](images/showcase/zh-CN/habits.png)

## 按习惯调整工作台

打开 **设置 → Smart WorkSpace**，按 `/` 搜索中文或英文，也能搜到折叠区域里的项目。试着调整预览图中的线条宽度，再打开 **已修改** 核对变更。启动方式、左侧入口、字体和主题色都可以在这里设置。

<details>
<summary>看看图表预览如何随线条宽度改变</summary>

![搜索图表设置，调整线条宽度后还原，并查看已修改的项目。](images/showcase/zh-CN/settings.gif)

</details>

[工作台设置](images/showcase/zh-CN/settings.png) · [原始分辨率 MP4](images/showcase/zh-CN/settings.mp4) · [设置说明](../README.zh-CN.md#工作台设置)

## 专注和提醒

你可以设置专注轮数、每轮时长和休息间隔，让计时器以横条、竖条或气泡的形式置顶。有效专注满 60 秒后，选择保留就能在历史里找到这次记录。新装默认每次询问是否 **也记入日记**，写入前可以预览。中断详情默认不写入。

<details>
<summary>早期 Windows 实录 · 番茄钟、全局闪念和智能专注</summary>

下面这些视频展示的是早期界面。点任务旁的播放键可以启动番茄钟，再点正在运行的计时器可找回浮窗。

![从今日待办启动番茄钟。](images/showcase/zh-CN/overview.gif)

[计时器截图](images/showcase/zh-CN/overview.png) · [原始分辨率 MP4](images/showcase/zh-CN/overview.mp4)

启用全局快捷键后，可以在其他应用里随手记下想法。此实录使用 `Ctrl + Alt + Shift + F9`。保存后焦点回到原窗口。

![在 GitHub 页面打开全局闪念，保存一条想法并在 Obsidian 中查看。](images/showcase/zh-CN/capture.gif)

[闪念截图](images/showcase/zh-CN/capture.png) · [原始分辨率 MP4](images/showcase/zh-CN/capture.mp4)

**智能专注** 发现你打开受限应用或网站后，会先观察一段时间。如果到时仍未离开，计时就会中断。下面的示例使用模拟的知乎页面，观察时间为五秒。

![智能专注观察被限制的网站五秒后中断计时。](images/showcase/zh-CN/focus.gif)

[智能专注截图](images/showcase/zh-CN/focus.png) · [原始分辨率 MP4](images/showcase/zh-CN/focus.mp4)

</details>

<details>
<summary>浏览器配对和邮件提醒</summary>

要使用网站规则，请在 **番茄钟** 打开 **智能专注**。从 **浏览器连接** 导出扩展文件夹，在 Chrome 或 Edge 加载，再核对配对码。普通番茄计时和应用规则不依赖这个扩展。

设置 SMTP 账户后，可以给待办设提醒时间和收件人，发送前预览邮件主题与正文。请保持 Obsidian 和当前库打开以便发出提醒。过期提醒不会自动补发。

<img src="images/showcase/zh-CN/reminders.png" alt="待办提醒设置与邮件正文预览" width="520">

</details>

## 备份待办

2.2.0 支持离线使用和两台 Windows 电脑轮流编辑。先在原机完整备份并升级，两端安装同一版本。同步整个隐藏目录 `.smart-workspace/`、笔记和附件，排除插件目录。业务数据使用 JSON 和 JSONL，包含早期记录的 `history/` 也要一起同步。一端保存并停止编辑，等同步工具在两端传完，再到另一端继续。已打开的工作台会自动更新。[升级、同步范围与恢复](../README.zh-CN.md#数据与备份) · [文件格式与兼容范围](workspace-storage.zh-CN.md)

<details>
<summary>本机数据和统计存储说明</summary>

- 项目笔记与日记是库内 Markdown 文件。待办、项目统计、习惯和已结束专注随 `.smart-workspace/` 传输。计时、设备偏好和邮件凭据保留在本机。
- 笔记统计从启用采集时开始，计算 Markdown 编辑器内可确认的输入，也可以选择计算粘贴文字。`.smart-workspace/` 中的输入统计只保存日期、相对文件路径、删除标记和字数，不保存输入正文。
- 桌面功能通过 Windows PowerShell 支持快捷键、通知、应用发现和前台应用识别。专注期间，配对扩展通过本机回环连接向插件报告活动网站的域名。邮件提醒由你配置的 SMTP 服务发送。

</details>

我还在学软件开发，欢迎和我分享你在库里怎么用它。遇到问题也欢迎提 Issue，附上插件版本、Obsidian 版本和复现步骤，方便我排查。

[提交问题](https://github.com/Winter-Simon/obsidian-smart-workspace/issues) · [开发计划](https://github.com/Winter-Simon/obsidian-smart-workspace/issues/1) · [所有版本](https://github.com/Winter-Simon/obsidian-smart-workspace/releases) · [MIT 许可证](../LICENSE)
