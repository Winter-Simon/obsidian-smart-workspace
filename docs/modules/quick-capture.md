# Module — Quick Capture

默认身份实际加载安装目录中的 bundled `assets/obsidian.png`；自定义图片通过 Electron 原生文件选择器（不可用时使用 file input fallback）选取后复制到 Vault 内 `.smart-workspace/assets/quick-capture/`，设置只保存库内相对路径。自定义文件失效时回退 bundled Obsidian 图片，隐藏模式才移除 identity slot。

Identity resolver 会显式返回 `primaryPath`、`fallbackPath`、`sourceKind` 与存在性；WPF 的 image layer 与 vector fallback layer 是 sibling，图片加载成功时不会被 fallback 层的 opacity 隐藏。Settings 在切换到 custom 后立即显示选择入口并恢复预览。

Composer 使用内容高度：单行输入保持紧凑，多行最多增长到合理上限后内部滚动。

不得碰：

- Alt+Q
- WPF helper transport
- pending/recovery
- canonical writer
- `.ps1 + -File`
