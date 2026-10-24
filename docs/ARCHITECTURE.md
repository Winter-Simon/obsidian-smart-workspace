# 1 ARCHITECTURE — Smart WorkSpace

## 1.1 One fact, one owner

业务事实由 domain owner 持有，Month / Week / Today / Statistics / status bar / native window 都只是 projection。不要在视图层复制第二份状态。

## 1.2 Focus

```text
entry UI
  → FocusCoordinator        插件生命周期装配
      → FocusController     会话、phase、计时、recovery 的唯一 owner
          → FocusStore      结构化持久化
          → DiaryFocusJournal  人类可读投影
      → FocusDesktopFloat   原生窗口 projection
```

运行时生命周期：`idle / running / paused / awaiting / recovering / finishing`。磁盘 active schema 保持 v1。时钟由时间戳派生，窗口关闭、最小化、隐藏、renderer reload 都不能自行结束会话。

`FocusCoordinator` 负责 Store/Journal 初始化、heartbeat、recovery modal、status bar、native float 和 unload；`main.ts` 只提供宿主回调和入口 UI。

Focus reward 是 completed Focus history 的**派生消费层**，不进入 FocusSession schema。`FocusRewardStore` 只按 immutable sessionId 维护 tomato credit/revoke；未来 Collection Economy 再消费 tomato 余额。Collection 不能反向修改 Focus，奖励状态也不写用户 Markdown。详细见 `docs/modules/focus-rewards.md`。

## 1.3 Todo

Todo 的事实源是 Markdown + stable ID。视图可做 optimistic patch，但持久化成功后才是事实。Project 关联不改变 Todo owner。普通 Todo 不需要运行时状态机。

## 1.4 Reminder

Reminder scheduler 只依赖 `ReminderHost`：app、settings、reminderState、通知与邮件发送能力。它不拥有主插件 UI，也不反向 import `main.ts`。

## 1.5 Calendar Inspector

Inspector 是 Calendar workspace 的单一详情 surface，可 overlay 或 pinned；body 独立滚动。详情打开时 Escape 属于当前 Inspector 交互：先关闭/取消最内层编辑或临时层，再关闭 Inspector；监听不能依赖焦点必须位于右侧面板。

## 1.6 Settings

持久化字段和可见设置不是一回事。旧字段可以为数据兼容保留；若已无运行时消费者，则不得继续显示为用户控件。

## 1.7 Daily close snapshot

白天的 live facts 仍由各自 owner 持有：Todo / Project Todo / Project Action / Metric / Focus / Weekly。`DailySidecar.mainline` 只是当天执行指针，不复制业务事实。

“今日收卷”是历史边界。已有 `DailyCloseSnapshot` 负责冻结收卷时刻的统计、评级与守成结果；执行反馈闭环第一期只在同一 snapshot 中增加可选的人类结果说明、主线历史投影和下一行动历史投影。主线历史副本可以保留标题、完成状态、项目和当时周承诺，因为这些值离开当天后可能变化；它们只用于历史，不反向成为 live owner。

唯一可改写这一边界的执行例外是“昨日补录宽限期”：只允许在次日显式进入，只开放昨日完成状态与数量等执行事实，结束时重新从昨日 canonical facts 结算。旧 `DailyCloseSnapshot` 必须进入 `closeCorrections` 修订历史；新的 `streakCredit` 单独冻结 Streak 所采用的 `progress + journalComplete`。普通历史修正不更新 `streakCredit`，因此超过次日宽限期的编辑不能事后续上 Streak。旧 sidecar 没有 `streakCredit` 时继续回退到既有 snapshot，保持向后兼容。

当前 live 下一行动始终从 canonical Project Todo Markdown 派生。`closeSnapshot.nextAction` 只回答“当天收卷时系统认为下一步是什么”，不得作为当前项目下一行动的编辑入口。昨日宽限期重算沿用原 snapshot 的守成规则、主线历史与下一行动历史，不用今天的项目状态重写过去上下文；补收历史日期若没有当时事实，也不猜测。

Focus 可以进入未来的执行证据 projection，但 Focus 时长本身不构成完成事实。

## 1.8 Weekly execution feedback

Weekly 的 canonical owner 仍是 `.smart-workspace/weekly-focus.json` / `WeeklyFocusStore`。一条 commitment 的 live identity 由 `weekStart + projectId` 决定；Daily feedback 不写回 Weekly store。

Week 读取当前周最多 7 个 `DailyCloseSnapshot`，按历史证据投影到已有 commitment。`mainline.weeklyOutcome` 表示收卷时已解析到当时的 active Weekly commitment，是强历史证据；若它缺失，只能在 Weekly entry 的有效 `createdAt` 不晚于 `closeSnapshot.closedAt` 时按同项目归属。无法证明历史关系时不回填、不猜测。

反馈只是 Week projection：`resultNote` 优先作为人类结论，否则使用收卷时的主线完成/推进事实；`nextAction` 仅作为历史下一步提示。Daily feedback 不自动改变 Weekly state，也不形成新的周完成率、评分或项目事件。

一周最多 7 个 Daily close，因此第二期直接按日期读取 sidecar 即可，不建立全局 Daily index 或重复缓存。

## 1.9 Platform boundary

Native/Electron 能力只在 adapter/coordinator 边界使用。核心业务逻辑不能依赖窗口是否存在。开发部署与正式 release 分离，正式部署保留 vault 中的 `data.json`。
