# Module — Review

Review is the bridge between long-term intention and Today execution.

## Subviews

Review exposes `待审 / 意见 / 决议` and a visible `+ 新建意见` action. 待审聚合到期项目、意见和异常/到期决议；决议列表包含所有相关的有效决议，而不只显示到期项。

## Opinion

意见是人类可读的 Markdown 实体，默认目录为 `个人工作区/发展与改革委员会/档案馆`。它支持 3/7/14/30/自定义天数周期、审议记录、编辑周期和归档。审议会更新上次/下次日期并追加历史轨迹。

## Opinion → Decision

转换创建现有 schema 的新稳定 Decision，写入 `来源意见`，保留原 Opinion，并标记 `已转决议` 与对应决议链接。

## Project Review

Running Project 可生成 checklist、ad-hoc action 或 cumulative metric quota recommendation；Today 显示 quota 为数量任务，项目指标记录仍是 canonical truth。

## Review row visual contract

项目审议与决议审议共用同一套 row/main 网格结构与信息层级。项目名、决议名及“查看详情”均为带圆角边框的可点击链接；“周期”是打开周期设置的动作按钮，“开始审议 / 立即审议”是启动审议流程的动作按钮，不伪装成文件链接。链接与动作按钮保留独立键盘焦点和点击语义。
