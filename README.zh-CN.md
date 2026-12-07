# Smart WorkSpace 智能工作空间

[English](README.md) · 简体中文

Smart WorkSpace 把待办、周规划、项目和专注放在同一个 Obsidian 工作台里。你可以先记下一项任务，拖到本周某一天，填写预计用时，完成后在统计里回看。

[下载 Windows 桌面版 2.0.11](https://github.com/Winter-Simon/smart-workspace-public/releases/tag/2.0.11) · [查看 2.x 源码](https://github.com/Winter-Simon/smart-workspace-public/tree/release/2.x)

## 安装到自己的库

适用于 **Windows 桌面版 Obsidian**，本发行版支持 Obsidian 1.15.1 及以上。每个库独立安装，同一份 ZIP 可以重复使用。

1. 下载 `smart-workspace-desktop-2.0.11.zip`。打开目标库的配置目录，默认是库根目录里的 `.obsidian`。如果设置过自定义配置目录，请使用自己的目录。
2. 把 ZIP 里的整个 `smart-workspace-desktop` 文件夹解压到配置目录下的 `plugins`。检查最终路径为 `plugins/smart-workspace-desktop/manifest.json`，同级应有 `main.js`、`styles.css` 和 `assets`。
3. 在 Obsidian 的「设置 → 第三方插件」中允许使用第三方插件，刷新插件列表，启用 **Smart WorkSpace**。
4. 用命令面板运行 **打开 Smart WorkSpace**。首次启用时插件会为当前库初始化本机待办存储。

**已有用户**：该安装包使用独立插件 ID。先停用旧 Smart WorkSpace 或测试版。如果库中已有内部版本的待办存储，请先在新库试用；当前安装包不提供旧存储迁移。以后更新同一公开版本时，在停用插件后覆盖安装包中的文件，保留插件目录里的 `data.json` 和 `environment.json`。

## 第一次使用

- 在 **待办** 建一项任务。在 **规划** 展开「待安排」，把任务拖到某一天，点击任务旁的估时位置填写预计用时。
- 在 **今日** 查看当天安排。完成一项任务后，在 **统计** 查看完成趋势和当天明细。
- 在 **日历** 选择日期，查看待办或记录关键事件。在 **项目** 建立项目并关联任务，在 **习惯** 记录重复行动。
- 点击页首的页面名称切换视图。工具栏可启动番茄钟、新建项目、打开闪念。日记和项目目录可在「设置 → 数据目录 → 资料目录」中修改。

## 页面顺序和快捷键

打开「设置 → Smart WorkSpace → 导航页」。拖动页面或点击上下箭头即可调整题头菜单顺序。在「闪念 → 快捷键」点击键位，按下新组合键即可保存，按 Esc 取消。Obsidian 左侧图标使用宿主的排序。

闪念默认开启。进入「设置 → Smart WorkSpace → 闪念」可以查看今天的写入路径和段落、开启或关闭闪念、更改名称和图标。首次使用时，如果没有保存过 Obsidian 日记配置，请点击「设置日记目录」选择库内文件夹或明确选择库根目录。提交后会在当天的 YYYY-MM-DD.md 中追加带时间的记录，缺少文件或段落时自动创建。关闭闪念会暂停系统闪念快捷键并保留已有笔记。

在同一组设置可修改文件名（用 `{date}` 代表当天）、Markdown 段落标题和时间格式。默认文件名为 `{date}.md`。自定义文件名会独立保存，日历与专注摘要仍使用标准日记。新安装默认写入 `# 闪念`。在「数据目录」中可以指定日记模板；没有模板时仅初始化日期属性和实际写入的段落。「项目」中可修改封面选择器读取库内图片的目录。

## 智能专注浏览器扩展

需要按网站控制专注时，在「设置 → Smart WorkSpace → 番茄钟 → 浏览器配对」点击「打开扩展目录」。在 Edge 或 Chrome 的扩展管理页开启开发者模式，选择「加载已解压的扩展程序」，选中刚才打开的文件夹。回到插件点击「生成并复制」，在扩展选项中选择浏览器、粘贴密钥并启用，最后在插件点击「检测连接」。升级后在浏览器扩展管理页重新加载扩展。

插件 ZIP 已包含扩展。单独安装时，可解压同版本的 `smart-workspace-browser-extension-2.0.11.zip` 后加载其中的 `smart-focus` 文件夹。网站识别在本机完成，扩展会在有效专注期间向插件报告当前标签的域名。使用普通计时器无需安装扩展。

## 本地行为分析

在 **设置 → Smart WorkSpace → 数据目录** 中可开启「本地行为记录」，默认关闭。开启后，工作台会把页面访问、页面停留时间、待办操作类型和专注事件写入本库的 `.smart-workspace/telemetry`，按月份和设备保存为 JSONL。记录不包含任务标题或笔记正文，不上传。点击「查看统计」可以汇总最近 30 天的活动。关闭开关会停止采集并保留已有历史。

## 数据和备份

普通日记和项目资料位于当前库。待办的写入日志位于库内的 `.smart-workspace/todos`，插件目录中的 `environment.json` 记录库与本机存储的绑定。Windows 用户目录下的 `%LOCALAPPDATA%\SmartWorkSpace\SingleMachineTodo` 保存配套确认记录。

从 2.0.6 起，在原路径重建空库时，如果本机确认记录显示从未写入待办，插件会自动补齐空存储；仅缺少插件绑定文件时，插件会核对本机记录并回放库内数据，再恢复绑定。有历史写入而数据缺失时需恢复匹配的备份。

升级至 2.0.3 后，原 `.smart-workspace/todos/v1` 会整体迁入 `.smart-workspace/todos`。思论关联记录在载入时从 `thought-library/records` 上移到 `thought-library`。回退旧版时请恢复升级前的目录布局。

从 2.0.1 或更早版本升级时，插件会在首次启动将原 `Smart WorkSpace Data/todos/v1` 和已有的待办停用标记迁入隐藏目录。原目录中的其他文件会保留。如果新旧位置都有待办数据，插件会暂停待办写入，保留两份供核对。回退到旧版时，请同时恢复升级前的程序与配套数据备份。

习惯定义和打卡记录保存在库内的 `.smart-workspace/habits/habits.json`。从 2.0.0 升级后，首次读取习惯时会整体迁移旧版的 `.sws-habits-v1` 目录。新旧目录同时存在或旧档案异常时，插件会保留原文件并提示检查。

做完整备份时，关闭 Obsidian，同时备份**整个库（包括配置目录）**和上述本机目录。在同一台机器、同一 Windows 用户、原库路径下恢复匹配的备份。移动已初始化的库、更换设备或只同步其中一份，可能使待办无法打开。遇到存储不匹配时，先保留现有文件，避免删除确认记录后重新初始化。

邮件提醒需要自行配置收发地址和 SMTP 服务。启用网站图标等联网功能时，插件可能访问对应网站。安装包不附带笔记、账户配置或示例库。

## 从源码构建

2.x 源码位于 `release/2.x` 分支。在 Windows 上安装 Git、Node.js 和 npm 后运行以下命令。

```powershell
git clone --branch release/2.x --single-branch https://github.com/Winter-Simon/smart-workspace-public.git
cd smart-workspace-public
npm ci
npm run typecheck
npm run package
```

插件文件生成于 `build/smart-workspace-desktop/`，安装包生成于 `dist/`。

## 许可证

Smart WorkSpace 采用 [MIT 许可证](LICENSE)，版权所有 © 2026 Winter-Simon。随插件分发的第三方组件沿用各自的许可证，详见安装包内的 `THIRD-PARTY-NOTICES.txt`。
