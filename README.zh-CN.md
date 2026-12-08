# Smart WorkSpace 智能工作空间

[English](README.md) · [下载安装包](https://github.com/Winter-Simon/smart-workspace-public/releases/latest) · [版本记录](https://github.com/Winter-Simon/smart-workspace-public/releases)

Smart WorkSpace 是 Windows 版 Obsidian 里的个人工作台。把一项待办拖进本周的安排，到那天从「今日」打开它，点任务旁的播放键开始专注。项目资料、习惯打卡和随手记下的想法，也都能在这个工作台里找到。

![今日待办、项目进度和悬浮番茄钟](docs/images/showcase/overview.webp)

*新版字体预览，画面来自独立演示库。*

<details>
<summary>桌面工作台功能图集</summary>

### 全局闪念

![全局闪念](docs/images/showcase/capture.webp)

### 日历待办

![日历待办](docs/images/showcase/calendar.webp)

### 邮件提醒

![邮件提醒](docs/images/showcase/reminders.webp)

### 番茄钟与智能专注

![番茄钟与智能专注](docs/images/showcase/focus.webp)

### 项目管理

![项目管理](docs/images/showcase/projects.webp)

</details>

## 从本周计划到完成一项任务

假设周五要主持一场读书会。

1. 打开 **待办**，记下「整理读书会提纲」，加一项子待办「选出三个讨论问题」。
2. 打开 **规划**，从「待安排」把这项任务拖到周四，填上预计用时。当天已经排了多少工作，可以直接在日程上看。
3. 周四打开 **今日**，点提纲旁的播放键开始专注。准备好后勾选完成，周末到 **统计** 回看这一周完成了哪些任务、花了多少时间专注。

## 还可以做什么

| 想做的事 | 从哪里开始 |
| --- | --- |
| 把一个项目的资料和行动放在一起 | 在 **项目** 建立项目，关联待办和库内项目文档。 |
| 记录重复行动，回看某一天 | 在 **习惯** 的周视图打卡。在 **日历** 按日期查看待办和关键事件。 |
| 工作中随手记下一句话 | 在 **闪念** 绑定日记目录，预览今天会写入的文件和段落。文件名、标题、时间格式和快捷键都可以调整。 |
| 专注时按网站判断是否偏离任务 | 在 **番茄钟 → 浏览器配对** 配置可选的 Smart Focus 扩展。专注期间，扩展向本机插件报告活动网页的域名。普通番茄计时器可以直接使用。 |

## 安装

**适用于 Windows 桌面版 Obsidian 1.15.1 及以上。**

1. 在[发行页面](https://github.com/Winter-Simon/smart-workspace-public/releases/latest)的 Assets 中下载 `smart-workspace-desktop-<版本号>.zip`。
2. 将压缩包里的整个 `smart-workspace-desktop` 文件夹解压到库配置目录下的 `plugins`。默认配置下，最终应能找到 `.obsidian/plugins/smart-workspace-desktop/manifest.json`。
3. 在 **设置 → 第三方插件** 启用 **Smart WorkSpace**，然后从命令面板运行 **打开 Smart WorkSpace**。

更新同一 ID 的插件时，先停用插件，再覆盖安装包中的文件，保留 `data.json` 和 `environment.json`。如果以前使用的是其他 ID 的内部版，请先在单独的库试用。当前发行版不会导入旧版待办存储。

<details>
<summary>配置 2.0.13 的可选浏览器扩展</summary>

桌面安装包已经包含 `smart-focus` 文件夹，也可以从同一发行页面下载独立的浏览器扩展 ZIP。在 Edge 或 Chrome 的扩展管理页开启开发者模式，加载解压后的文件夹。回到 **番茄钟 → 浏览器配对** 点击 **生成并复制**，在扩展选项中选择浏览器、粘贴密钥并启用，最后回到工作台点击 **检测连接**。

</details>

## 常用设置

- **导航页**：拖动页面或用上下箭头调整工作台题头菜单。闪念的系统快捷键在 **闪念 → 快捷键** 中录入。
- **闪念**：默认开启。首次保存前需绑定日记目录，也可以明确选择库根目录。默认写入当天的 `{date}.md`，段落为 `# 闪念`。首次写入会补齐缺少的文件和段落。在这里还能更改名称、图标和写入规则。
- **数据目录**：选择日记目录和模板，也可以开启本地行为记录。该记录默认关闭，开启后按月份和设备写入 `.smart-workspace/telemetry/`，可汇总最近 30 天的页面停留、待办操作和专注事件。记录不含任务标题或笔记正文。
- **提醒**：如需邮件提醒，在此设置收发邮箱和 SMTP 服务。

## 数据与备份

日记和项目文档是库内的 Markdown 文件。待办日志位于 `.smart-workspace/todos/`，习惯记录位于 `.smart-workspace/habits/habits.json`。待办还依赖这台 Windows 电脑上的确认记录。

**完整备份待办**时，请关闭 Obsidian，同时复制整个库（含配置目录）和 `%LOCALAPPDATA%\SmartWorkSpace\SingleMachineTodo`。恢复时使用同一台电脑、同一 Windows 账户和原库路径，并配套恢复两份副本。只复制或同步库文件，可能导致待办存储无法打开。

<details>
<summary>旧版数据迁移与恢复</summary>

从 2.0.6 起，在原路径重建空库时，如果本机确认记录显示从未写入待办，插件会自动补齐空存储；仅缺少插件绑定文件时，插件会核对本机记录并回放库内数据，再恢复绑定。有历史写入而数据缺失时需恢复匹配的备份。

升级至 2.0.3 后，原 `.smart-workspace/todos/v1` 会整体迁入 `.smart-workspace/todos`。思论关联记录在载入时从 `thought-library/records` 上移到 `thought-library`。回退旧版时请恢复升级前的目录布局。

从 2.0.1 或更早版本升级时，插件会在首次启动将原 `Smart WorkSpace Data/todos/v1` 和已有的待办停用标记迁入隐藏目录。原目录中的其他文件会保留。如果新旧位置都有待办数据，插件会暂停待办写入，保留两份供核对。回退到旧版时，请同时恢复升级前的程序与配套数据备份。

习惯定义和打卡记录保存在库内的 `.smart-workspace/habits/habits.json`。从 2.0.0 升级后，首次读取习惯时会整体迁移旧版的 `.sws-habits-v1` 目录。新旧目录同时存在或旧档案异常时，插件会保留原文件并提示检查。

</details>

## 开发与反馈

在 Windows 上安装 Git、Node.js 和 npm，克隆仓库后，在根目录运行以下命令。

```powershell
npm ci
npm run typecheck
npm run package
```

插件产物在 `build/smart-workspace-desktop/`，安装包在 `dist/`。反馈问题时，请附插件版本、Obsidian 版本和复现步骤。[提交 Issue](https://github.com/Winter-Simon/smart-workspace-public/issues)

## 许可证

[MIT 许可证](LICENSE)。随包组件各自的许可证见发行包中的 `THIRD-PARTY-NOTICES.txt`。
