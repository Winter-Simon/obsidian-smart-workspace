# Module — Interaction Trace

## Contract

Interaction Trace 是 Smart WorkSpace 的本地自观察层，不是业务事实源。

- 存储：\`.smart-workspace/telemetry/YYYY-MM.jsonl\`，append-only，按月分文件。
- 默认开启，可在高级设置关闭；关闭后 runtime 不再写入。
- 不联网，不使用 telemetry SDK，不生成设备标识。
- 只记录短机器 token 与必要时长，不记录日记正文、Todo 文本、项目名、Focus subject/note、metric note 或描述。
- writer / cleanup 失败必须 fail-open：只影响观察数据，不能阻断用户动作。
- surface duration 通过 route/tab 切换记录，不使用 heartbeat。
- retention 约 180 天。

## Event categories

\`navigation\`：surface open/close、Dossier tab。  
\`execution\`：Focus、Todo、Daily close、Weekly state、metric record 等真实执行动作。  
\`management\`：Project edit、Review、Settings 等系统维护动作。

第一版只覆盖高价值入口，不追求按钮级完整性。

## Analyzer

\`src/data/interaction-analysis.ts\` 是纯函数层，当前不进入前台 UI。它可以按最近 N 天计算：

- surface opens / duration；
- navigation / execution / management 数；
- execution / management ratio；
- ≤5 秒 quick exit；
- modal open 后 cancel；
- 3 秒内同动作重复触发。

先积累真实使用样本，再决定是否做周级观察 UI；不要预先扩展为个人效率评分系统。
