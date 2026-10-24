# 0.22.0 UI Inventory

基线：0.21.6。目标是从现有重复实现中提取最小共享 UI primitives，不借机重画页面或修改业务模型。

## 当前重复规模

- `createEl("button")`：188 处。热点：Calendar 33、Dossier 24、actions/modals 17、Journey 14、Projects 12、Settings 12、Review 11、Statistics 11。
- `Setting.addButton()`：85 处。热点：actions/modals 39、Settings 17、feedback-modals 8、habit-modals 7、project-review-modal 6。
- `extends Modal`：42 个 Modal 子类，其中 actions/modals 16 个。
- `setIcon()`：61 处。Todo 21、Calendar 16、Dossier 8、Settings 7。
- `styles.css` 约 10k 行；按关键词命中的行数：button 154、toolbar 23、panel 26、inspector 29、badge 53、status 54、modal 92。

这些数字不是“必须全部迁移”的目标，只用于确认重复热点和后续抽取顺序。

## 已存在但未形成系统的基础

- `styles.css` 顶部已经有 spacing / control height / radius / border / surface / typography / motion tokens；0.22.0 应继续收敛这些 token，而不是另建第二套变量。
- `src/render/shared.ts` 已有 `iconButton()` 与 `createCard()`，说明 IconButton/Card 事实上已经出现局部 primitive，但命名和作用域仍绑定 homepage。
- `.smart-homepage-pill`、`.smart-homepage-status`、`.sws-weekly-node-badge`、`.sws-weekly-focus-status` 等承担相似的短状态标签语义，但视觉规则分散。
- Modal 大量重复使用 `new Setting(...).addButton(...).addButton(...)` 形成 footer/action row，没有统一入口。

## 第一批 primitives

1. `IconButton`
   - 统一 icon-only button 的 aria label、type、icon 注入、active/disabled 基本行为。
   - 第一阶段保留 `.smart-homepage-icon-button` 兼容类和现有 34px 几何，不做视觉重画。

2. `StatusBadge`
   - 提供 neutral / accent / success / warning / danger / muted 六种语义 tone。
   - 第一阶段只让共享 card count 接入，同时与旧 `.smart-homepage-pill` / `.smart-homepage-status` 共用基础 CSS。

3. `ModalActions`
   - 统一 Modal footer 中按钮创建、CTA 与 disabled 处理。
   - 第一阶段只迁移低风险的 Achievement 展示/编辑 Modal，验证抽象后再扩大范围。

## 第一阶段冻结区

- Focus native window：0.21.6 刚完成标准/缩略进度条实机验收，暂不迁移到 Web UI primitives。
- Calendar Inspector：Esc 与 surface 行为刚稳定，暂不做结构迁移；Calendar 其他已有 shared helper 只允许保持兼容性的间接接入。
- Todo / Project / Focus 数据模型与 Focus active schema 均不变。

## 后续迁移顺序

先验证第一批 primitives 的 API、CSS 与回归测试，再按 Settings / 小型 Modal / 普通 Toolbar → Review / Statistics / Projects → Calendar / Focus 的顺序推进。每类组件单独迁移、单独回归，不一次性替换全仓库。

## 第二批迁移

- Settings：新增 `addSettingIconButton()`，设置页 7 个 `addExtraButton()` 已统一经过该入口，集中处理 icon、tooltip、aria label、disabled 与 click；设置页不再直接创建 ExtraButton。
- 小型 Modal：`ThoughtTitleModal` 与 `DiaryRelayModal` 的普通 footer 已迁移到 `ModalActions`；复杂选择器、自定义列表与带业务状态的 footer 暂不强行迁移。
- 普通 Toolbar：新增 `createToolbar()`，统计页的执行周期工具条与月/年导航开始接入，并补充统一 `role="toolbar"` 与可选 aria label；原业务 class 与几何样式继续保留。
- 本批仍不触碰 Focus native window、Calendar Inspector、Todo/Project/Focus 数据模型。

下一批优先观察 Review / Statistics / Projects 中可直接复用的普通按钮、状态 badge 与工具条，再决定是否需要提取 Panel surface；不会为了覆盖率制造过度抽象。

## 第三批迁移

- 新增 `createButton()`：只统一 `type="button"`、可选 aria label / pressed / disabled 与 click 绑定，并挂载 `sws-button` 作为一致 focus-visible 入口；不统一按钮尺寸、颜色或业务态样式。
- Review：顶部主操作、视图 tabs、到期项目操作、意见行操作和文件链接开始复用 `Button / Toolbar`；到期状态接入 `StatusBadge`，旧 class 继续保留。
- Statistics：视图 tabs、执行区间、指标选择、月/年导航与“打开日记”等普通按钮接入 `Button`；日期地图和年度热力单元仍保留专用实现，因为它们是数据可视化交互单元而不是普通按钮。
- Projects：工作台操作区接入 `Toolbar`；列数控制、新建项目、空指标入口与本周承诺控制接入 `Button / Toolbar`；封面、项目标题、Focus 启动等具有独立几何/语义的控件暂不强行迁移。
- Panel 审计结论：Review 的 `.sws-review-section` 是轻量流式分隔段，Statistics 的 `.sws-statistics-trend-panel` 是图表工作区，Projects 的 `.sws-project-card` 是带 container query、阴影和生命周期状态的实体卡。三者虽然都可被口语称为“面板”，但结构、语义和视觉职责并不稳定重复，因此本批不新增 `Panel` primitive。
- Focus native window 与 Calendar Inspector 继续冻结；Todo / Project / Focus 数据模型均未改变。

后续先继续观察 Dossier / Journey / Review 等页面是否形成真正一致的 surface 契约；在此之前不以“Panel 覆盖率”为目标。普通按钮与 toolbar 则可以继续按低风险区域逐步收敛。

## 第四批与阶段验收

- Dossier：普通导航、项目主操作、Tabs、指标侧栏/周期控制、记录展开、关联链接和审议入口已接入 `Button / IconButton / Toolbar / StatusBadge`；专用指标卡、图表 hit target 等仍保留专用实现。Dossier 的原生 `createEl("button")` 已降到 2 处。
- Journey：顶部视图、筛选、成就操作与源文件入口已接入共享 primitive；图片预览按钮保留专用键盘激活逻辑，因此不强制迁移。Journey 原生 button 只剩 1 处。
- Review / Decisions / Header / Dispatch：Review 已无原生普通 button；Decision row、主导航以及今日反馈条的普通操作也进入共享入口。
- Modal：`ModalActions` 新增 warning 语义；Todo、日期、冲突处理、确认、项目调整/延期、快速创建、提醒、审议向导、健康检查、Daily Task/Habit、Project Review 等标准 Setting footer 已批量迁移。`Setting.addButton()` 全仓库由基线 85 处降到 32 处；剩余主要是 Settings 本身和带字段语义的行内业务按钮，不作为 footer 强行迁移。
- 当前原生 `createEl("button")` 由基线 188 处降到 103 处。剩余最大热点是 Calendar 33 处，其次是大型 `actions/modals.ts` 中的专用 body controls、Settings 和 Todo；该数字仍不是覆盖率 KPI。
- 横向无障碍审计：对 raw button 做了无文本/无 aria 的 5 行窗口检查，唯一候选是 Todo disclosure，实际已经具备 `title / aria-label / aria-expanded / aria-controls`；已迁移 Toolbar 候选也都具备 aria label。共享 focus-visible 与 disabled opacity 进一步收敛为 design tokens，并覆盖 Button / IconButton / legacy icon button / SettingIconButton。
- Surface 扩大样本后仍不抽 `Panel`：Dossier project overview card 是实体摘要卡，Journey highlight 是信息展示块，Review section 是流式分隔段，Statistics panel 是图表工作区，Project card 又承担生命周期与 container query。至少五类样本仍没有稳定共同的结构、语义和交互契约。
- Focus native window 与 Calendar Inspector 继续冻结；本阶段没有修改 Todo / Project / Focus 业务模型或 Focus active schema。
