# Tokenfold 工具结果压缩

将 `snchimata/tokenfold` 作为本地无损压缩引擎嵌入 DSH 官方 `ctx.toolResultPruner` 服务。

## 工作方式

- 保留 `dsh-compaction-basic` 作为会话级上下文压缩基线，只替换工具结果这一层。
- 官方 `ctx.toolResultPruner` 是单一 Cordis Service，不是注册表；本插件通过 patch 关闭顶层与三个预设隔离组中的官方 pruner 行，提供同名服务。
- 超过 `thresholdChars`（默认 8192 Unicode 码点）的工具结果文本先经本地 `tokenfold compress`（`--fidelity lossless`，默认 `balanced`）处理；仅在输出严格更小且落入阈值时才接受。
- 保留丰富的非文本块顺序；`pruneSession` 沿用官方 `compaction/prune` shadow-price 事件 + `tool/result` replace 事件协议，保证 token 计量与会话重放一致。
- tokenfold 无法把结果压到阈值以内时，自动回退到与官方一致的 head/middle/tail 裁剪，避免压缩流程卡住。

## 配置

在 `cordis.patch.yml` 对本插件行设置 `config`：

- `enabled`：总开关，默认 `true`。
- `thresholdChars` / `headChars` / `tailChars`：与官方基线一致，默认 8192 / 4096 / 1024。
- `minChars` / `maxInputChars`：送入 tokenfold 的文本长度区间，默认 1024 / 1048576。
- `preset`：`conservative` / `balanced` / `aggressive`，默认 `balanced`。
- `foldedRepresentation`：是否显式启用 JSON 列折叠，默认 `false`（保持默认值可读）。
- `timeoutMs` / `maxOutputBytes`：CLI 子进程超时与输出上限，默认 4000 / 4194304。
- `fallbackToHeadTail`：无法达标时是否回退官方裁剪，默认 `true`。
- `verifyDecode`：每次压缩后调用 `tokenfold decode` 逐字节校验，默认 `false`。
- `cliPath`：自定义 CLI 路径，默认使用插件自带的 `node_modules/tokenfold`。
- `logStats`：记录压缩统计，默认 `false`。

## 边界

- tokenfold 的收益取决于数据形态：重复日志与结构化 JSON 压缩明显，散文、独特堆栈可能无下降。
- 默认仅无损，不启用可逆裁剪、本地 retrieval store 或 Select v3 本地模型。
- 无服务时回退官方裁剪；要恢复官方基线，禁用本插件并重新启用 `tool-result-pruner` 行即可。
