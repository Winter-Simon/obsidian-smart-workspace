# Module — Primary Navigation Performance

## Goal

顶部一级导航 `今日 / 审议 / 日历 / 项目 / 统计 / 成就` 的“我已经切过去了”必须与后台数据是否完全 fresh 解耦。

本轮重点：Statistics / Journey。

## Two moments

### 1. shell visible

用户点击后立即发生：

```text
nav active
目标 content shell visible
cache body 或 loading body visible
```

这个时刻不等待 Vault/sidecar/project/achievement loader。

### 2. fresh visible

后台 ensure/revalidate 完成后：

```text
if request still current
  patch target body
  aria-busy=false
else
  discard DOM commit
```

## Cache states

推荐最少三个状态：

```text
fresh
stale
missing
```

- fresh：直接展示，不触发无意义 loader；
- stale：立即展示旧数据 + 后台 revalidate；
- missing：立即显示 target loading shell + cold load。

## In-flight dedupe

同一个数据 key 同时只能有一个 promise。

特别是 Achievement workspace：

```text
route entry
background prime
unlock sync
```

三条路径必须共享 ensure/in-flight，而不是各自完整计算。

## Dirty domains

集中在 refresh coordinator flush 附近更新 freshness：

Statistics：`diary / habits`。  
Achievement：`diary / projects / decisions / habits / journey`。

Managed write 若刻意吞掉 watcher event，调用方要确保对应 cache 的 fresh 状态仍正确，不可永久绕过 invalidation。

## External layout pressure

Obsidian 左/右侧栏插件会改变主工作区几何。Smart WorkSpace 不应要求用户放弃文件导航器，而应避免把侧栏动画的每个中间尺寸都当成需要完整重排的业务事件。

当前已针对 Notebook Navigator + Calendar 的实机卡顿做两层处理：Notebook Navigator 保留 `dualPane`、auto reveal、recent/tags/properties，只将 `paneTransitionDuration` 从 150ms 调为 0ms；Calendar Month 的 `ResizeObserver` 对连续尺寸变化做短 debounce + 单帧 reconcile。

诊断时不要把坚果云同步当作既定主因：正式 Vault 当前 Nutstore 配置已经排除整个 `.smart-workspace`，所以 telemetry / sidecar / progress snapshot 不进入它的实时同步链。除非该排除规则以后被用户修改，否则不要为了“优化 telemetry”再改 Nutstore filter。

## Instrumentation

至少记录：

- route input；
- target shell visible；
- fresh content visible；
- cache hit/stale/miss；
- relevant loader counts。

CI 测结构与计数；真实 Obsidian 看 timing 分布，不用单次绝对毫秒做脆弱 gate。
