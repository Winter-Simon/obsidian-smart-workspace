# DESIGN SYSTEM — Smart WorkSpace

## 1. 产品视觉定位

Smart WorkSpace 是桌面生产力工作台，不是网页 SaaS Dashboard。视觉基调保持纸张感、留白、中文排版优先、克制边框、少量 accent、稳定几何和低噪音动画。

现代化的目标不是增加卡片、渐变、圆角或阴影，而是让不同工作区共享同一套层级、导航、控件和 surface 语法。默认优先连续工作面，而不是把每段信息包装成独立卡片。

提高可见性时按以下顺序处理：

`位置 / 顺序 → 分组 → surface 对比 → typography → color → elevation`

颜色和阴影是最后手段，不用于弥补结构层级不清。

## 2. 全局导航与信息架构

Application Shell 使用统一中性 Canvas：透明 56px Rail 与一整块 Main Workspace 相邻。Main 内 Header 为品牌 | 当前页面状态 | 常驻操作三列；Main 保留 14px 圆角、8px Shell 边距、轻边框、无阴影与 `overflow: clip`，不新增第二侧栏。

要求：

- 一级 Rail 默认固定 48–56px，仅显示图标，不使用传统文字 Sidebar 展开 / 收缩；
- 图标中心位置必须永久稳定，active / hover 不改变 geometry；
- Rail 不承担产品品牌展示，只承担一级导航与必要 shell affordance；
- 主工作区继续优先获得横向空间，Calendar / Today / Statistics 不得被永久辅助栏挤压；
- Smart WorkSpace、个人工作区与自定义品牌 / 题头图统一留在 Main 的 Header，禁止在窄 Rail 中截断；
- 一个 Rail icon 只能有一个 tooltip owner；若使用 custom tooltip，则移除 native title，保留 aria-label。

### 2.1 三种导航语义

- **Global route navigation**：切换应用一级工作区。当前使用 fixed icon-only Workspace Rail，不使用永久文字 label 和大面积实色按钮。
- **Workspace tabs**：切换同一工作区的一级子视图，例如 Dossier 的总览 / 数据 / 历史、Statistics 的执行 / 年 / 习惯、Review 的子视图。统一采用 baseline + active indicator 的 Tab 语言。
- **Segmented control**：切换同一数据表面的局部展示模式，例如 Focus 计时模式。Calendar 的 本月 / 展望 / 回顾 是时间 perspective，不按普通 segmented display mode 处理。不得与 Workspace Tabs 混用。

## 3. 视觉层级

所有常规页面按六层理解：

| 层级 | 含义 | 典型对象 | 默认表现 |
| --- | --- | --- | --- |
| L0 | Canvas | 页面背景 | Obsidian primary surface |
| L1 | App Chrome | Header、全局导航 | 无阴影、低对比 |
| L2 | Workspace Chrome | 页面标题、Tabs、Toolbar | typography + divider |
| L3 | Work Surface | Todo、项目列表、日历、统计主体 | 连续行 / 网格 / 分组 |
| L4 | Context Surface | 今日主线、callout、局部 summary | secondary / accent-soft surface |
| L5 | Detached Surface | Modal、overlay Inspector、popover、native Focus | 独立 surface + elevation |

阴影主要属于 L5。普通页面内容不得因为“是一个矩形区域”就默认产生 elevation。

## 4. Surface 与容器

### 4.1 连续工作面优先

Today、Review、Statistics、Dossier 的主体优先使用 section、row、divider 和 typography 建立层次。不要把每个 section 都转换成独立 Card。

适合完整 container boundary 的对象主要包括：

- Project library tile；
- Modal；
- Calendar overlay Inspector；
- popover / menu / tooltip；
- Focus native window；
- 需要明确局部边界的数据可视化 surface。

### 4.2 背景层次

常驻页面尽量只使用三类 surface：

- `--sws-surface`：主工作面；
- `--sws-surface-secondary`：次级分组、quiet area；
- `--sws-surface-accent-soft`：当前上下文、selection、轻强调。

Hover 使用 `--sws-surface-hover`。不要在页面私有 CSS 中不断增加只差 2–3% 的 `color-mix()` 作为新的视觉层。

App Header 与 Shell 使用 `--sws-canvas`，Rail 透明且无独立边界 / 圆角容器，selected 使用 40×40 局部中性 surface，图标主体与外轮廓统一由独立 railFillColor 投射，内部白色负空间收在外框内。Main 使用 `--sws-surface`；Canvas < Main < Content < Raised 的明度顺序在 Light / Dark 均成立。浅色 Canvas / Surface / Secondary 只由 `lightSurfaceColors` 设置投射，Dark 保持主题 token。一级导航 selected（含窄窗 fallback）使用中性前景与 Canvas 混色，accent 留给内容状态与主要行动。Calendar overview 保持 8px 内层圆角、无外框和阴影；Calendar preview / Inspector（含正文）、Focus source popover 与页面局部菜单使用实体 Raised surface。

Calendar Inspector、Modal、Focus native window 都是实体应用表面，默认使用不透明或近乎不透明中性色；dense text 上不使用 glass。

## 5. Design tokens

0.21.1 之后已有的 token 是默认 adapter layer，应优先复用，不再建立第二套通用变量。

### 5.1 Spacing

基础 spacing 为：

- `--sws-space-1: 4px`
- `--sws-space-2: 8px`
- `--sws-space-3: 12px`
- `--sws-space-4: 16px`
- `--sws-space-5: 24px`

新 UI 优先落在这些档位。页面私有的 `.35rem / .55rem / .75rem / .9rem` 等微调只在确有几何理由时保留，不再作为默认做法。

密度按用途分三类：Compact 用于列表行和 toolbar；Standard 用于普通工作区；Editorial 用于 Dossier / Markdown 等阅读面。密度不是全局统一值。

### 5.2 Radius

- `--sws-radius-sm: 5px`：小按钮、小输入、紧凑 control；
- `--sws-radius-md: 8px`：segmented、局部 surface、普通 control；
- `--sws-radius-lg: 12px`：大型独立 surface、Project tile；
- Main Workspace：14px，仅用于 App Shell 的主工作面，内部内容区优先 8px；
- `--sws-radius-pill`：状态 token、switch 等真正需要胶囊几何的对象。

不再为普通页面新增 6 / 7 / 9 / 10px 等通用圆角档位。

### 5.3 Typography

现有字体 owner 保持：

- `--sws-font-display`：产品身份和少量 display 标题；
- `--sws-font-body`：普通界面；
- `--sws-font-numeric`：计时、统计数字、稳定宽度数值。

后续应把大量 `.70em–.95em` 的页面私有字号逐步收敛到少数 semantic type scale；在没有新增 type token 前，不因单页美化继续扩张字号档位。

### 5.4 Motion

- `--sws-motion-fast: 100ms`：hover / focus；
- `--sws-motion-base: 140ms`：局部状态变化；
- `--sws-motion-slow: 180ms`：surface enter / exit。

统一使用 `--sws-ease-standard`。动画短、直接、无 bounce / spring；reduced motion 必须可用。动画只表达状态连续性和 surface 来源，不承担装饰作用。

空间级 motion 允许高于通用 token：

- Calendar 由原生纵向滚动控制连续周时间带，不再使用整 Board 翻月动画；显式切换回顾 / 展望保留上下滑动，回顾向下、展望向上，并支持 reduced motion / 快速取消；
- Inspector floating placement / pin-unpin：约 160–220ms。

这些不是新通用 token 的授权。实现应 compositor-friendly，不使用 fixed-FPS timer，不在动画循环中反复读写 layout，并应随 60/90/120/144Hz 系统刷新自然运行。

### 5.5 Elevation

默认页面工作面无阴影。未来若补充统一 shadow token，只保留少量语义层：popover 与 detached overlay；在此之前优先使用 Obsidian `--shadow-s` 等已有变量，不新增页面私有大阴影。

Project tile 的默认 elevation 应逐步降低；hover、keyboard focus、drag 或 detached 状态才可增加物理层次。

## 6. 控件语义

0.22 UI primitives 是共享控件入口，已有：

- `createToolbar`
- `createButton`
- `createIconButton`
- `createStatusBadge`
- `createWorkspaceTabs`
- `createWorkspaceHeader`
- `addModalActions`

新页面或既有页面迁移时优先使用这些 primitive；业务 class 可以继续存在，但不应重复实现通用 geometry、focus、disabled、motion。

### 6.1 Button hierarchy

- **Primary**：当前局部 surface 的主要推进动作；一个局部 surface 通常最多一个。
- **Secondary**：明确可见但不主导的普通操作。
- **Ghost**：Toolbar / row 中的低 Chrome 操作。
- **Icon**：图标语义足够明确时使用，必须有 accessible name。
- **Overflow**：低频操作统一进入 `…` 或 context menu，避免一行永久出现多个同权重按钮。

Accent 用于当前状态和主要行动，不用于装饰。

### 6.2 Status badge

共享状态优先经 `createStatusBadge()` 的 `neutral / accent / success / warning / danger / muted` tone 表达。业务 class 可以修饰内容，但基础高度、padding、radius 与 tone 不应重新发明。

Badge 只表达状态，不承担主要操作。可点击状态控制若同时具有 action 语义，应在视觉和 ARIA 上明确其为 control，而不是伪装成静态 badge。

### 6.3 Workspace Header

`createWorkspaceHeader()` 只负责 L2 页面身份骨架：title、简短 description 与可选 page-level actions。它不拥有 Tabs、不生成 Card，也不替业务页面决定 breadcrumb、cover、status 等对象专属内容。

Review / Statistics 这类标准工作区直接使用该 primitive；Dossier 只复用相同 header geometry，并保留档案式 breadcrumb / cover / status。Header 后紧接 Workspace Tabs 时，由 Tabs baseline 承担主要分隔，不再给标题区叠加第二条底线。

## 7. 页面级层级

### 7.1 Header 与首页 Shell

Main 内 Header 承载品牌、当前页面上下文和常驻操作；Calendar Header 是周期、视角与显示的唯一主控区，小窗换行保留控制，不恢复主体 toolbar。一级导航继续由既有 Rail / 窄窗 fallback 承担。

Workspace Rail 的稳定契约是“单一几何 + quiet shell”：每个一级导航项使用同一枚现有 SVG 几何，inactive / hover / active 不替换 SVG、不缩放、不重绘实心版本。Rail 融入 Shell，不拥有独立柱状背景、右边界、圆角或阴影；组间只留连续的轻量空隙；tooltip 继续由宿主 aria-label 负责。

Rail 图标名义尺寸 24px，40px 按钮保持点击区域。外框笔画 1.4px，内部细节 1.25px；轮廓的笔画 / 尺寸比例保持轻盈，不改图形语义。

题头图片属于装饰层，只存在于 Main 内既有 Page Header 边界。默认关闭；启用时采用 cover，并允许用户调节 0–100% 图片 opacity，默认 22%。图片不得推动导航位置。

### 7.2 Today

Today 是高频执行工作台，不是 Dashboard。

“今日主线”是 L4 执行上下文 rail，位于主导航与今日反馈状态之间，只回答“现在主要推进什么、属于哪个已有项目 / 周承诺、如何继续做”。不重复评级、Streak、完成度或专注统计，不增加大阴影。

Today 顶部多个 rail 必须区分权重：主线最高；反馈 / 收卷是状态层；日记入口是工具层；随后回到主体执行区。不能让每条横栏都使用同等级边框和背景。

实现上，主线可使用轻 accent surface 与细 accent 边；反馈 / 收卷使用透明 report rail + divider，不使用圆角卡片背景；日记工具层默认透明、标题降为 muted，仅异常信息允许提高警示权重。

Todo 保持内容优先：标题与完成控件稳定，Focus 等上下文操作按 hover / focus 显现，低频操作进入 disclosure / menu。

### 7.3 Projects

Projects 是 library / tile 浏览面，可以保留 Project tile、cover、动态列密度和进入 Dossier 的交互。现代化重点是降低默认 elevation、明确卡内信息主次，而不是取消卡片。

卡片视觉优先级：项目身份 / 截止与逾期 / 整体进度 → 本周推进 / 下一行动 → 指标 / 最近推进 / 描述。

Project tile 默认不使用 elevation；边框与主 surface 建立静态边界，只有 hover / keyboard focus 等明确交互状态才允许轻量 `--shadow-s`。不得通过 scale / translate 制造网页卡片悬浮感。描述和最近推进属于辅助信息，不应与进度、下一行动争夺视觉权重。

### 7.4 Dossier

Dossier 是档案式深层工作区，应作为成熟桌面 detail page 的参考：breadcrumb、标题、状态、主操作、Tabs、正文 / 数据 / 历史连续展开。

Overview 减少 Dashboard card 化，优先使用档案摘要 section、divider 和连续内容。Tabs 作为 Workspace Tabs，不与 segmented control 混用。

Project Overview 采用一张连续档案面：项目概况与最近变化可占全宽，待办与关键指标在宽视图并列、窄视图纵向排列。section 之间只用留白与 divider，不为每个 section 设置独立背景、圆角或阴影。

### 7.5 Week / Month / Calendar

Week 核心只保留本周主线、本周节点、本周一句话；删除七日节奏及其入口。Header 周范围固定 MM.DD–MM.DD（补零、en dash）。

Calendar 保持高信息密度，但现代化的重点是降低视觉噪声、提高扫读效率，而不是强行把 Board 一屏铺满。

当前 Calendar 有三个稳定时间 perspective：本月 / Natural、展望 / Outlook、回顾 / Review。它们属于时间语义，不是普通 filter。周期前后移动 / 今天属于导航命令；显示 ▾ 是当前 perspective 的 presentation preference。

Calendar Board：

- Continuous Virtual Week Calendar 使用原生纵向滚动，隐藏 scrollbar，跨月连续；
- 按宿主真实可用高度展示约 3–5 行周，DOM 仅保留可见周与前后各两周缓冲；
- Header 月份由第一主要可见周的周四决定；今天将当前周置顶；滚动只 patch 周行和 period；
- 事件优先使用低饱和 micro-card / soft strip，而不是高重复 dot；
- 同日内容过多使用 +N；
- Review 支持 精简 / 标准 / 完整 与细项显示开关，但只改变 projection。

Today / Week 图片 Hero 共用亮度采样缓存和文字 palette。OverlayStrength 控制左侧文字区渐变 veil，向右透明；TextTone auto / dark / light 均生效。标题、说明、提醒与状态处于同一内容层，不拆成不同半透明卡片；Week 继续消费已有 weeklyMainlineBackground* 设置。

### 7.6 Review

Review 是 inbox / triage 工作区，不是 CRUD 管理后台。行内只保留必要主要动作，低频动作进入 overflow。子视图统一使用 Workspace Tabs，不再使用与 Dossier / Statistics 不同的一套高饱和 Tab 语言。

### 7.7 Statistics

Statistics 是 report workspace，不是 KPI card board。结构优先为 headline metrics → primary chart / report → diagnostic section。Summary rail 的上下边界语言优先于一排浮起卡片。

### 7.8 Modal

Modal 是 L5 detached surface，应逐步统一 anatomy：标题 / 简短说明 → 主体 section / field → warning / helper → footer actions。不同业务 Modal 不再自行决定一套独立 footer、间距和主次动作语言。

共享 anatomy 只提供 `Modal Header / Section / Notice / Footer`。Header 负责标题、meta 与一句说明；Section 负责局部语义分组；Notice 只表达 info / warning / danger；`addModalActions` 是标准 footer。业务字段、Setting、校验与提交仍由各 Modal 自己拥有，不建立通用 Form 状态层。

### 7.9 Inspector

Calendar Inspector 使用 left / right floating + pinned-right 三态空间模型。

交互契约：

- left arrow = floating-left；
- right arrow = floating-right；
- pin = dock to pinned-right；
- pinned 后点击 Calendar 空白不关闭；
- unpinned 点击空白关闭；
- Esc 始终关闭；
- 点击其他日期时保持当前 placement，只 patch 新日期内容；
- pinned-right 时 Calendar 主区允许为稳定右栏让出空间；
- unpin 恢复最近 floating placement。

左右 placement control 不得承担 previous / next date。未来若需要前后日期导航，应单独设计。Inspector 使用共享 `--sws-elevation-overlay`，内部 tabs 保持低 Chrome。

### 7.10 Focus

Focus float 只显示当前任务、上下文、时间和即时操作，不复制 Today / Statistics。Standard 用于完整即时控制；Compact 横向常驻且必须保留 pin + glyph + subject + timer；Sidebar 是 Compact 的纵向转置，不是另一套控制台。

Sidebar 保持书签式窄边、竖排 subject、横排 timer 和 2px 纵向进度轨；不常驻暂停 / 休息 / 结束 / 停靠按钮，不做边缘磁吸。拖出 work-area 时只约束回可见区域。双击恢复 Standard，timer 可单击恢复，右键菜单承载低频操作。presentation 切换不得影响会话事实或计时连续性。人工验收过的 Focus 交互不因视觉统一重新设计。
Pomodoro 轮次是 session segments 的只读 projection，不新增 `round` 持久化字段：当前 focus 显示下一未完成轮，break 归属于刚完成的 focus 轮，break 结束 awaiting 则进入下一轮。只显示“第 N 轮”，没有计划总轮数时禁止伪造 `N/M`。Standard 可把轮次并入上下文；Compact 用低权重 `第N轮`；Sidebar 用更短的 `N轮`。
休息结束是一次性 attention，而不是长期高亮状态：可见 native float 做约 1s accent pulse，并短暂显示“休息结束”；随后 awaiting 稳定为“待继续”。若 float 已隐藏/最小化，才使用 Obsidian Notice 兜底，不能同时 pulse + Notice 造成重复提醒。
Focus 启动器的模式选择属于 Segmented Control 语义。Obsidian Modal 与 native window 可以各自实现，但应共享 compact radius / low-elevation active state / 100–140ms motion；不得通过视觉对齐改变 Standard / Compact / Sidebar 的几何或会话事实。

当前 Focus Launcher 进一步要求：

- mode active 只使用极浅 tint / underline，不使用浓紫大块；
- timing stepper 的 − / + 是唯一步进 hit area，number input 只负责直接输入；
- wheel 不得意外改变数值；
- Source Picker 采用 command-palette / object-picker 语法，分组、轻卡片、浅 selected + check，避免大面积灰底和逐行粗分割线；
- 标准桌面尺寸遵循 one axis = one scroll owner：Modal 不因 Picker 展开新增滚动，Picker 浮层自身只在超量时拥有一根 vertical scrollbar，永远不出现 horizontal scrollbar；
- Source Picker 默认 Today Todo / Project 双列，free option 跨两列；窄宽度再退为单列。


### 7.11 Focus + Workbench execution blueprint

当前实现必须同时遵守 `docs/FOCUS_WORKBENCH_BLUEPRINT.md`。该蓝图不是“多做几张卡片”的授权，而是执行层级与反馈语义：

- Today 主线是执行中心；双栏 splitter 保留，左 Project / 右 Todo；
- 今日完成度继续可见，并允许用户理解 65% Streak reference 的距离；开工前字母评级降权；
- Contextual Focus 优先一键启动，完整参数进入 preset / advanced settings；
- Pomodoro 每轮完成使用全局 detached Checkpoint，跨 route 可见；
- Project / Statistics 只消费 Focus history projection，不复制 owner；
- semantic icon / progress / bars / timeline / ring 等图形必须携带信息并复用 shared primitives；
- 生成蓝图中的渐变、圆角、图案不是必须逐像素照搬，视觉实现仍服从本设计系统的 surface/elevation 约束。

### 7.12 Completion / Settlement language

Focus 的“完成感”采用统一 settlement language，而不是计时器换文案：

- **Target reached**：时间目标已到但 session 未结束，不使用 completed glyph / “专注完成”。
- **Round completed**：Pomodoro segment 已落盘，使用 completion glyph + completed duration + source + accumulated facts + persistence copy。
- **Session ended**：整次 Focus 结束，使用同一视觉语言生成 final settlement。
- 完成 surface 的主数字优先是“已完成时长”，不是 overtime。
- 完成 surface 只保留一个 primary CTA；休息是默认 primary，继续专注 secondary，结束 low emphasis。
- completion motion 使用 100–180ms 状态过渡；reduced motion 静态切换。
- 完成感来自“已经发生并被记录”的事实，不使用金币、烟花或高刺激庆祝替代产品反馈。
- Global Checkpoint 与 native Standard 不形成两套竞争完成 UI；global 为主，native 为 projection / fallback。


## 8. Interaction 与可访问性

- 键盘 `focus-visible` 必须清晰；
- icon-only control 必须有 aria label；
- Escape 关闭最内层临时状态，再关闭当前 surface；
- 时间和关键数字使用稳定宽度；
- pointer coarse 场景不能依赖 hover 才暴露唯一操作入口；
- reduced motion 必须可用；
- 不为了覆盖主题使用宽泛 selector、动态 style 或新的无必要 `!important`；
- overlay / popout / native window 必须从正确 document / window 上下文派生。

## 9. 需要补充的设计能力

现有 token / primitives 已足以承担本轮页面现代化。Workspace Header、Workspace Tabs、Segmented Control 与 Modal anatomy 都已有真实跨页面 / 跨 surface 使用；`--sws-elevation-raised / overlay` 也承担普通 raised 与 detached overlay 两种层级。后续只有在更多真实重复出现后，才考虑继续新增：

- 通用 Section Header；
- 更完整的 semantic typography tokens。

不要先造完整组件库再找使用场景。新增 primitive 必须至少解决多个真实页面的重复语义。

## 10. 迁移原则

现代化采用渐进迁移，不做一次性换皮：

1. 先统一设计规则、tokens 和 shared primitive 语义；
2. 当前主动阶段优先完成 Focus Picker overflow、Inspector 空间语义、fixed Icon Rail 与 Calendar presentation settings；
3. 精修 Today 的层级，但不改变事实 owner 和双栏执行结构；
4. 调整 Projects elevation 与卡内 hierarchy，Dossier 减少 Dashboard 化；
5. fixed Icon Rail 成立后清理旧 expanded / collapsed 状态和 CSS，不再投入传统 Sidebar 收缩动画；
6. 已验收业务 owner 与会话事实保持不变，交互回归可以修复。

迁移期间同一语义的新代码不得继续复制旧页面私有样式。优先把重复视觉规则吸收到 token / primitive，再让页面成为 projection。

## 11. 已验收基线

0.23.0 已确认的产品交互继续作为稳定基线：`项目 → 本周承诺 → 今日行动 → Focus` 是连续执行路径；今日主线只保存 identity pointer；Focus Sidebar 只是桌面投影；题头背景是可撤销个性化。UI 现代化不得借机新增第二套 Task / Goal / Project 状态，也不得破坏这些已验收交互。
