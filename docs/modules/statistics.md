# Module — Statistics

一级：执行 / 专注 / 年 / 习惯。

## Product semantics

执行趋势默认最近 30 日，可切 90 日/本年。每日完成度是离散观测，7-day moving average 是主连续线；Y=0–100，**65% 为 Streak reference**。

Streak reference 是帮助用户理解“距离连续条件还有多远”的事实，不是道德评分。Today 必须继续能看到当天完成度；Statistics 负责更完整解释。

## Focus workspace

`统计 → 专注` 是独立 report surface，但不成为新的 Focus owner。

信息层级固定为：

1. 今日有效专注 headline
2. 今日轮次 / 单次最长 / 可选日目标 progress
3. 近 7 日有效专注节奏
4. 本周投入去向
5. 深度工作诊断
6. 今日 Focus 时间轴

Focus 统计只读取 completed archived `FocusSession`；删除或修正历史后自然重算，不写第二套统计状态。

正确性规则：
- pause 从有效时长中扣除；
- 跨午夜 segment 按本地日期边界切分；
- 轮次数按完成的 focus segment 计数，以 segment 结束日归属；
- source attribution 优先 `projectId + projectNameSnapshot`，无项目时再区分 Todo / Weekly / Free；
- Project attribution 不扫描 Markdown。

深度工作 projection 可包括：
- 60min+ blocks
- 90min+ blocks
- mainline share
- theme switches
- longest same-theme duration

今日时间轴至少显示：
- start/end
- source / subject
- effective duration
- detail/overflow entry

禁止把这些数据直接变成效率分、道德评级或 Project completion。

## Lazy data contract

Statistics 数据按当前 presentation 请求：
- 执行 30 -> 90 只 ensure 扩展缺失数据；
- 90 -> 30 无额外读取；
- 本年按当前年份 ensure；
- 不为当前 tab 预加载不需要的其他大视图。
- Focus 只加载它需要的 Focus history projection。

## Cache / invalidation

同 key loader 必须 in-flight dedupe。stale cache 可以立即用于 route visible，然后后台 revalidate；fresh result 只在 route/request 仍有效时 patch。

## Streak correctness

不要因为执行趋势只显示 30 日，就用 30 日窗口错误计算可能超过 30 日的 current/best Streak。

可以复用独立 streak summary、缓存历史 fact/index，或加载正确性所需最小事实。

禁止直接把“显示窗口”当成“计算历史窗口”。
