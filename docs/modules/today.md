# Module — Today

Today 把长期计划落到当天可执行事项。Todo 的 canonical source 是日记 Markdown + stable ID。

## Layout

桌面主布局必须保留可调左右分栏：
- 左：`今日推进`，属于 Project/长期推进世界；
- 右：`今日待办`，属于普通 Todo 库存世界。

二者性质不同，不为了视觉统一合并。窄屏可以堆叠。

`今日记录` 继续存在，但属于维护层，视觉权重低于主线和执行区。`思论` 仍是高频专题写作入口；`实录` 提升为“今日收卷”的最终产物入口，而不是普通并列日记按钮。收卷工作区负责临时汇总当天素材、留下最多 3 条关键事件并撰写实录；诊断属性次级。完整契约见 `docs/DAILY_CLOSEOUT_BLUEPRINT.md`。

## Mainline

今日主线是 Today 的最高权重执行上下文，只保存 identity pointer，不复制 Project/Todo truth。

空闲态投影：
- 关联 identity
- 当前推进
- 下一行动
- 今日已投入
- round count
- Focus primary action

Focus active 时：
- 若当前 Focus 匹配主线，主线进入 execution state，显示 subject/timer/round/今日投入；
- 若不匹配，显示轻量 current-focus projection，但不得改写主线 pointer。

## Progress / Streak

- **今日完成度 / 进度必须保留。**
- 用户依赖它估计距离 Streak 条件还有多远。
- 当前统计语义中的 65% 是 Streak reference；Today 只保留轻量 reference tick，并可通过 tooltip / title / aria-label 解释。
- 删除常驻可见文案“Streak 参考 65%”。
- 不要把 reference 做成强制任务目标或道德评分。
- 字母评级不再作为开工前高权重信息；优先进入收卷/结果语境。
- Streak 本身可以显示，但视觉权重低于主线和完成度。

## Interaction

Todo 完成采用同帧 optimistic feedback，但持久化才是事实；失败必须 rollback。较重的 dispatch/achievement 刷新应延后，不替换正在交互的 Today 行。

数量子任务的叶节点拥有输入，父项只做汇总。Project 关联 Todo 不因此改变 owner。

Focus entry 遵循：
- 有上下文：默认一键用当前 preset 开始；
- 无上下文：进入 Quick Start；
- 低频参数进入 advanced settings；
- 不新增第二套 Focus state。
