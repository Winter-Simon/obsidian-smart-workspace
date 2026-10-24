# Module — Settings

## Contract

- 设置用于用户可理解、可生效的行为/呈现选择，不复制业务事实。
- 每个可见 setting key 必须存在真实运行时消费者。
- 已失去运行时对象的旧字段可以留在 schema/migration 里兼容，但 exposure 必须是 legacy/automatic/workspace-control，而不是 setting-tab。
- 设置搜索只索引真实可见行。
- migration 优先保证旧 `data.json` 安全。

- `interactionTraceEnabled` 属于高级 → 设置维护；默认开启，直接控制本地 Interaction Trace writer。关闭后不得继续写 telemetry。
- Interaction Trace 设置说明必须明确“仅本地、无正文内容”，不能模糊成云端遥测。

`tests/settings-presentation.test.ts` 负责防止无运行时消费者的僵尸项重新进入设置页。
