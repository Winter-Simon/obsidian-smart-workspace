# Focus Rewards / Physics Collection Economy

## 产品定位

这是 Smart WorkSpace 的可选正反馈层，不是 Focus 本身，也不是新的工作事实系统。

核心链：

`FocusSession → tomato reward → box purchase → collectible draw → series progress`

现阶段只实现到 box inventory。真正的 collectible draw 等 `smart-workspace-physics` 内容池成熟后接入。

用户已明确：“补齐一个系列”比单件稀有度更重要。因此经济系统要提供随机探索、定向馆区和最终确定性稀藏兑换三条路径，避免系列被极低概率永久卡住。

## Owner 与数据流

```text
FocusController / FocusStore
  completed FocusSession
          ↓ read-only
FocusRewardStore
  credit / revoke tomatoes
          ↓
Collection Economy
  grant / spend / box inventory
          ↓
future Collection Engine
  draw / duplicate / voucher / series
          ↓
Collection UI + Statistics
```

硬规则：

- FocusController 永远不调用 CollectionEngine。
- Reward 只消费 committed Focus history。
- 删除/作废 Focus 要能撤销对应收入。
- Collection spending 不反向写 Focus。
- 用户 Markdown 不存奖励 ID 或余额。

## 番茄规则 v1

按 `effectiveFocusSeconds`：

| 有效专注 | 番茄 |
| --- | ---: |
| <25m | 0 |
| 25–39m | 1 |
| 40–69m | 2 |
| ≥70m | 3 |

单 session cap = 3。

这是一套 reward policy，不是 Focus “合格/不合格”的定义。1 分钟以上的短 Focus 仍可合法进入 Focus history，只是可能没有番茄。

## 激活与历史

实验功能默认关闭。

第一次开启：
- 写内部 `activatedAt`；
- 发一次 8 tomato founding grant；
- 旧 Focus 不逐条 backfill；
- 之后只结算 `endedAt >= activatedAt` 的 completed Focus。

这样避免新经济上线时一次性用旧历史打穿内容池。

## Box economy

### 综合发现箱

- cost: 2 tomato
- future draw: 全馆随机
- 长期优势：馆藏凭证收益更高、跨馆探索更强

### 馆区研究箱

- cost: 3 tomato
- user chooses district
- future draw: 对应学科馆内部随机
- 优势：追系列方向性更强

馆区：

`classical / electromagnetism / thermo-stat / relativity / quantum / condensed-matter / particle-field / mathematical-physics`

### 专题研究箱

预留，暂不开：
- cost proposal: 5 tomato
- 只在系列接近完成时使用
- 需等真实 series schema 接入后再实现

## Future voucher / rare collection

“馆藏凭证”不在 Economy v0.1 伪造。它未来来自：
- opening box base reward；
- duplicate conversion。

用途：
- 稀藏室 deterministic exchange；
- 替代 0.x% 的核心必需藏品概率。

原则：影响系列完成的核心稀缺藏品必须存在确定性获得路径。极低概率可以用于特殊装帧/纪念变体，但不能卡住系列。

## 系列结构

未来系列同时有：
- 小型 4–6：高频“补齐”
- 中型 7–12：阶段目标
- 大型 15–30：长期工程

同一藏品可跨多个 series。抽到一件时优先反馈它推进了哪些系列，而不是只显示 rarity。

## 使用统计

Collection 功能必须纳入 Smart WorkSpace 本地统计，用于改善体验，不用于评价用户。

可记录：
- activation
- tomato credit/revoke
- box purchase / blocked
- box type
- district token
- future open / duplicate / voucher / series-complete
- future time-to-purchase / time-to-open

不得记录：
- Focus subject
- Focus note
- Todo 文本
- 项目名
- 自由输入的收藏备注

## UI 原则

- Focus 结束不强制弹开盒。
- 可以轻提示“番茄 +N”，但默认连续工作优先。
- 钱包与盒库存放在 Statistics/Collection surface，不塞进 native Focus float。
- 余额不足、重复保护、兑换规则必须可解释。
- 不做 SSR/N/R 稀有度驱动的手游视觉。

## Implementation status · 2026-09-25

### 已实现

- `FocusRewardStore`：Focus 派生 tomato credit/revoke。
- `CollectionEconomyStore`：activation、一次性 8 tomato founding grant、spend、unopened box inventory。
- 实验设置默认关闭；激活前 Focus 不追溯。
- general 2 / district 3。
- 钱包负值以 debt 表示，不允许继续透支购买。
- 馆藏 UI 已升级为一级 `收集` 工作区，子 Tab 为 `兑换 / 仓库 / 收藏`；Statistics / Focus 只保留专注事实，Journey / 成就不再承载馆藏。
- Interaction Trace 已覆盖 activation / grant / credit / revoke / purchase / blocked。
- purchase 与 collection read 不再在点击时重新 reconcile 全量 Focus history，也不触发整页统计刷新；收集工作区使用局部状态更新。
- `兑换` 采用商店式商品卡；`仓库` 独立呈现 unopened inventory；`收藏` 使用博物馆展柜与系列语义，为真实素材接入留出稳定位置。
- collection view open 与 purchase durationMs 已纳入本地使用轨迹，便于后续优化入口发现率和卡顿。

### 尚未实现

- physics catalog import
- box open / draw
- collectible ownership
- duplicate conversion
- 馆藏凭证
- series progress / complete
- 稀藏室
- 动画

下一阶段必须等 `smart-workspace-physics` Batch 01 QA 后再开始。

## Current freeze · 2026-09-27

Collection 扩张暂停。已有 reward/economy/一级收集工作区全部保留，但当前开发资源优先投入 Workbench + Focus + Global Checkpoint + Project/Statistics feedback。

直到用户重新明确启动 Collection 开发前：
- 不接 catalog；
- 不做 draw / duplicate / voucher / series；
- 不做开盒动画；
- 不把 tomato / collection UI 塞进 Focus runtime 或 round checkpoint；
- 不让本模块反向改变 Focus lifecycle。
