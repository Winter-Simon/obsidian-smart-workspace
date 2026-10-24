# DECISIONS — Current

历史逐版本决策保留在 Git 与 `docs/releases/`，不再复制进默认上下文。以下只保留仍约束当前开发的决策。

## D1 — One fact, one owner
同一业务事实只有一个 owner；其他界面都是 projection。

## D2 — Human-readable Markdown is a product contract
机器身份、幂等与缓存信息不得污染用户正文。

## D3 — Stable IDs carry cross-feature identity
Project/Todo 等跨视图引用使用稳定 ID，不以展示标题作为长期身份。

## D4 — Planning is a funnel
项目 → 周承诺 → 今日行动 → 专注执行；不要在各层复制同一任务树。

## D5 — Month is the time scanner
Month 保持时间扫描职责；Day Inspector 提供上下文详情而不是另一个任务系统。

## D6 — Focus is cross-cutting and single-session
Focus 不是顶级页面；全局最多一个活动会话。

## D7 — Focus timing and recovery have one owner
`FocusController` 持有会话/phase/时间事实；重载或睡眠造成的歧义由 recovery 流程显式解决。

## D8 — Window lifecycle is not Focus lifecycle
隐藏、最小化、关闭 native window、renderer reload 都不等于结束专注。

## D9 — Countdown and breaks are guidance
倒计时到零不强制停止；休息是建议；暂停是合法数据。

## D10 — Todo stays Markdown-owned
Todo 由 Markdown + stable ID 持有；Project 关联不改变 owner，也不自动改写 Project checklist 进度。

## D11 — Statistics are diagnostic
统计描述执行事实，不做无证据因果推断；Focus 时长不成为强制 Streak 条件。

## D12 — Settings must map to a real decision
无运行时消费者的旧字段可以兼容保留，但不展示僵尸控件。

## D13 — Do not invent state machines for symmetry
只有真实存在跨重载/异步生命周期与非法转换风险时才引入状态机。

## D14 — Interaction hierarchy is nested
Escape 等退出操作先处理最内层临时状态，再处理所属 surface；实现不能依赖用户先把焦点移动到 surface 内。

## D15 — Solid, stable UI beats decorative UI
实体 surface、稳定布局、清晰 focus/aria、reduced motion 优先于 glass、复杂动效和装饰。

## D16 — Dev deploy and release deploy are different
测试库可部署未 bump 的开发构建；正式库只部署经过 release gate 的版本，并保留 `data.json`。
