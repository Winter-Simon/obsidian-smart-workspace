# Module — Calendar

## Purpose

Calendar 是时间地图，不是第二套任务数据库。

它负责把已有 owner 的事实按时间语义投影出来：

- daily/date-bound Todo → DailySidecar；
- Project deadline → Project owner；
- Key Event / day state → Diary frontmatter；
- Record / Thought → Diary；
- historical score/outcome → locked close snapshot /既有 feedback owner。

## Perspectives

Calendar 有三个稳定 perspective state：

- natural：本月；
- outlook：展望；
- review：回顾。

它们不是普通 filter。

### Natural / 本月

真实自然月，以 today 为分水岭。

过去：

- Key Event；
- day state。

默认不显示历史 Todo、completed Todo、Focus、Record 全文。

今天：

只显示少量真正具有行动价值的内容：

- 明确时间事项；
- important Todo；
- deadline；
- appointment / reminder。

未来：

- dated Todo；
- deadline；
- appointment；
- exam；
- trip；
- leave；
- important reminder。

语义是：过去 = 记忆，今天 = 行动，未来 = 承诺。

### Outlook / 展望

时间窗口：today → today + 29 days。

只显示未来承诺，不显示历史 Key Event、历史 Record、completed historical Todo。允许比 Natural 更高的信息密度。

标题应表达真实窗口，例如：未来30天 · 9/28—10/27。

### Review / 回顾

时间窗口：today - 29 days → today。

Review 是“选择性历史摘要”，不是历史 Todo dump。

默认使用 标准 preset：

- Key Event；
- completed important；
- project progress；
- day state；
- closeout / record marker。

默认关闭：

- normal completed；
- routine / habit；
- unfinished item。

显示 ▾ 支持 精简 / 标准 / 完整 preset，并允许细项开关：

- 关键事件；
- 已完成要事；
- 项目推进；
- 普通已完成待办；
- 例行 / 习惯；
- 未完成事项；
- 日状态；
- 收卷 / 实录标记。

这些都是 presentation preference，不创建新的 canonical owner。

Review 可以有极淡 presentation tone，但禁止红绿 KPI heatmap。

## Perspective motion

时间空间关系：

~~~text
回顾 ↑
本月
展望 ↓
~~~

切向未来：旧 Board 向上离场，新 Board 从下方进入。

切向过去：旧 Board 向下离场，新 Board 从上方进入。

Review ↔ Outlook 直接保持时间方向，无需渲染中间 Natural。

Motion：

- 330–360ms；
- 旧 / 新 Board 同时存在，以整 Board translate 为主；
- opacity 只作极轻辅助；
- 不 scale、不 3D、不 bounce、不逐 cell 动画、不 tween grid geometry；
- geometry 在动画前一次测量，动画期间不反复读写 layout；
- 快速连续切换必须安全 cancel / supersede；
- 动画结束清理 outgoing Stage / will-change；
- 不使用 JS fixed-FPS timer，尽量随 60/90/120/144Hz 系统刷新自然运行；
- prefers-reduced-motion 下静态切换或极短 crossfade。

## Toolbar

主 Toolbar 收敛为：

~~~text
‹ 时间标题 今天 ›        本月  展望  回顾    显示 ▾
~~~

旧的 关键事件 / 过去事项 / 已完成 不再全部常驻。高级显示项进入 显示 menu。

项目截止是例外：V4 默认全部投影所有具有有效 deadline 的项目；显示 menu 只保留“项目截止”总开关，不要求用户逐项目手选。

默认 perspective 规则必须足够聪明，不能要求用户天天手动管理 filter。

## Calendar Board

- 整个月历是一张 Board；
- weekday/header boundary 保留；
- week horizontal separation 很淡；
- vertical day-column line 大幅弱化，可接近不可见；
- 普通 day cell 不做独立 card；
- row height 不强制均分 viewport，不以“一屏铺平”为目标；
- week row 使用有限 content-aware height，桌面端允许比当前更舒展；
- 同一 week 7 个 day cell 保持等高，不同 week 可按内容密度适度增高；
- Board 可自然超过 viewport，由主页面滚动；
- 单周增长有上限，超过后统一 +N；
- Calendar 下方自然留白是允许的；
- 空白日保持空白；
- 事件主要语言从 dot + 裸文字升级为淡色 micro-card / soft strip；
- Key Event、Todo、deadline 每项只保留一个主要视觉编码；
- 普通事项、important、project deadline、routine 使用有限的低饱和语义色；
- Key Event / normal / important / project deadline / routine 的基础颜色允许用户在 Appearance settings 中分别配置；
- 用户选择的是 semantic base color，实际 Calendar surface 必须自动转成 light/dark theme 都可读的低饱和 tint，禁止直接铺高饱和纯色；
- Key Event 默认优先显示 1–3 条；空间允许时第 4 条也直接显示，第 5 条起才进入 +N；
- item 之间保留约 2–4px 呼吸间隔；
- +N 是唯一 overflow 提示；
- today = accent day number + 小“今天” + 极淡 surface；
- selected = 细 inset ring。

## Typography

Calendar 不再用普遍 600+ 字重制造层级。

目标：

- period/title：约 560；
- weekday：430–480；
- day number：500–540；
- Key Event / important：430–470；
- normal event：400–440；
- secondary metadata：380–420；
- toolbar：430–480；
- Inspector body：400–440。

页面级主标题或真正 section heading 才允许接近 600。

层级主要来自字号、留白、位置、颜色、marker、alignment。

## Day Inspector spatial model

Inspector 有三种稳定 presentation state：

- floating-left；
- floating-right；
- pinned-right。

默认点击日期时打开 transient floating surface；placement 由 auto / 最近用户选择决定。

placement：

- auto；
- left；
- right。

auto：

- 点击左半边日期 → 优先右浮；
- 点击右半边日期 → 优先左浮；
- 尽量避开 selected cell。

用户可手动 left / right，并记住本地 UI 偏好。

Pin 语义：

- pin = dock right；
- 进入 pinned-right 后详情固定为最右侧工作栏；
- Calendar 主区为固定详情栏让出空间；
- 点击不同日期只更新右侧详情内容；
- 切换一级 Tab / workspace route 后再回到 Calendar，保留 pinned、open、selected date 与当前 Inspector section；
- 点击“今天”以及“本月 / 展望 / 回顾”切换时同样保留 pinned/open；视角切换可以更新日期窗口，但不得解除固定右栏；
- 未 pin 的 transient Inspector 离开 Calendar 时仍关闭；
- unpin 后恢复最近一次 floating-left / floating-right。

未 pin：点击 Board 外空白可关闭；日期格空白仍选择该日期。

Esc 在所有状态下始终关闭。

## Inspector information architecture

Inspector 是“一天的摘要检查器”，不是 Diary Reader。

顶部：

- 日期；
- left placement；
- right placement；
- pin；
- close；
- Key Event 默认 0–3 条，空间允许可展示第 4 条；
- day state。

交互契约：

- left arrow → floating-left；
- right arrow → floating-right；
- pin → pinned-right；
- pinned 时点击 Calendar 空白不关闭；
- unpinned 时点击 Calendar 空白关闭；
- 点击其他 Calendar date → 保持当前 placement，只 patch 新日期内容；
- Esc 始终关闭。

左右 placement button 不承担 previous / next date。若未来增加日期前后导航，必须在日期标题旁使用另一组明确的 date navigation control。

一级导航：

- 执行；
- 实录；
- 思论；
- 属性。

执行：

- daily Todo / Project pointer / deadline projection；
- 使用紧凑 row；
- 不默认铺开 description、subtodo、tags、menu 与所有 metadata。
- 查看过去日期时，历史行继续保持紧凑且不开放普通编辑；未完成项可通过右键执行“补做完成”，普通可移动 Todo 还可延期到今天、明天或指定未来日期；
- “不做”不建立额外状态：用户不操作即保持原未完成事实；
- 历史补做/延期只改变 live Todo 当前事实，不回写过去已经冻结的 closeSnapshot、Streak 或历史战果。

实录：

- 默认约 4–6 行；
- 提供 展开全文；
- 不在 400px 浮窗中直接塞完整长文。

思论：

- 默认文章标题 + 小标题目录；
- 主动展开才 lazy render 正文。

属性：

- 关键词；
- 人物；
- 睡眠；
- 日状态；
- 请假说明；
- 修正历史。

## Escape

Esc 不依赖焦点位于 Inspector。若存在更内层编辑/临时层，先关闭内层；再次 Esc 关闭 Inspector。

## Owner boundary

Calendar 永远只做 projection：

- 不复制 Daily Todo；
- 不复制 Project Todo；
- 不复制 Key Event 正文；
- 不创建 Review tone 数据库；
- 不把 floating/pin/placement UI 状态写进业务 owner。
