# Journal / Diary V2

## Purpose

Diary 是给人阅读的历史正文，不再承担每日 Todo 数据库。

Diary V2 的人类正文核心是：

- 实录；
- 浮记；
- 思论。

frontmatter 保存人类可理解的日属性与历史索引。

## Canonical human metadata

Key Event 改为 frontmatter canonical：

~~~yaml
关键事件:
  - 推免大会
  - 确定日记与 Todo 解耦
  - 完成专利修改稿
~~~

顺序就是 Calendar 展示顺序。

新增 day state：

~~~yaml
日状态: 正常
请假说明:
~~~

首版只支持 正常 | 请假。

继续保留既有人类属性：

- 关键词；
- 人物；
- 睡觉时间；
- 起床时间；
- 日终收卷。

睡觉时间与起床时间仅作为可选兼容属性保留；缺失时不得阻塞收卷、不得显示“属性待补”，也不得影响当前 journal / Streak 完成判定。

## Daily Todo owner

每日 / date-bound Todo canonical owner 迁入 DailySidecar。

DailySidecar 至少保存：

- stable id；
- title；
- completed；
- completedAt；
- important；
- reminder；
- quantity；
- children/subtodo；
- template / habit identity；
- 其他现有 Todo runtime 必需字段；
- Todo → 浮记 projection ledger。

新 Diary 不再自动创建 # 待办 section。

future dated Todo 不再为了存任务而创建 minimal Diary Markdown。

todoHeading 只保留 legacy compatibility / migration 辅助，不再是新 owner。

Project Todo 不迁移：继续由 Project Markdown + stable ID 持有。

无日期 Inbox 不迁移：继续使用现有 calendarInboxPath Markdown。

## Legacy Todo migration

必须安全、幂等、可恢复：

~~~text
backup legacy Diary
↓
parse Todo section
↓
write DailySidecar
↓
read-back verify
↓
成功后才允许移除 legacy Todo section
~~~

backup 放到类似：

.smart-workspace/backups/diary-v2/

迁移必须保留：

- stable id；
- subtodo；
- quantity；
- reminder；
- important；
- template / habit identity；
- completed state；
- 能可靠恢复的 completion metadata。

任何失败都不能破坏原 Markdown。禁止不可恢复的一次性批量删除。

## Key Event migration

parseKeyEvents 优先读 frontmatter。

legacy # 关键事件 继续作为 fallback。

迁移流程同样遵循 backup → write → read-back verify → cleanup。

Key Event 正文不在 sidecar 再复制一份。provenance 可以存在 DailySidecar / closeout draft。

## Todo 进入 Diary 的唯一方式

Todo 不再以 task syntax 作为数据库写进 Diary。

在收卷时，当天最终仍 completed 的 daily Todo，且尚未投影的，幂等追加到 浮记，例如：

~~~text
- 15:00 完成 · 整理专利修改稿
- 17:24 完成 · 阅读量子力学第二章
~~~

不得使用 - [ ] 或 - [x]，避免再次被 Markdown Todo parser 识别。

以收卷时最终状态为准。

projection ledger 必须保证重复收卷、补录、correction 不重复插入。

## Leave semantics

日状态=请假 表示当天不参加执行考核，不等于完成 100%。

必须：

- 不自动完成 Todo；
- 不自动延期 Todo；
- execution 不记 100%；
- Streak 不增加；
- Streak 也不因请假断掉；
- execution average / denominator 排除请假日；
- 不要求完成 core habit 才维持 streak；
- 仍可正常写实录 / 浮记 / 思论。

## Daily Closeout

继续沿用 2+1：

Stage A：素材 + Key Event。

Stage B：Key Event reference + Record。

Diary V2 后素材 owner：

- Todo material → DailySidecar；
- Project material → Project owner；
- Focus material → Focus owner；
- 浮记 / 思论 → Diary。

完成收卷顺序：

1. final completed daily Todo → 浮记 projection；
2. save Key Events frontmatter；
3. save Record；
4. read-back verify；
5. close snapshot / Streak pipeline。

不得出现 UI 显示收卷成功，但 Diary / metadata 未可靠写入。

## Human prose rule

用户正文不注入新的机器 marker。stable identity、幂等 ledger、migration state 等机器信息放结构化 sidecar。
