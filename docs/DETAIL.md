# Tokenfold 工具结果压缩

将 `snchimata/tokenfold` 作为本地无损压缩引擎嵌入 DSH 官方 `ctx.toolResultPruner` 服务，并配合前瞻性的会话 token 预算控制。

## 工作方式

- 保留 `dsh-compaction-basic` 作为会话级上下文压缩，只替换工具结果这一层；patch 同时把三个 preset 中 `compaction-basic` 的 `thresholdRatio` 前移到 **0.25**（`headroomTokens: 8192`、`retainRatio: 0.12`），即 1M 窗口下会话达到约 **250K token** 就开始会话级摘要压缩，压回约 105K。
- 官方 `ctx.toolResultPruner` 是单一 Cordis Service，不是注册表；本插件通过 patch 关闭顶层与三个预设隔离组中的官方 pruner 行，提供同名服务。
- 额外注册 `agent/pre-step` 预算监听：每步之前用 `ctx.tokenMeter` 测量会话 token，达到 `budgetRatio`（默认 0.25）× 模型窗口时主动调用 `pruneSession()`，不必等上下文溢出。
- 超过 `thresholdChars`（默认 4096 Unicode 码点）的工具结果文本先经本地 `tokenfold compress`（`--fidelity lossless`，默认 `balanced`）处理；仅在输出严格更小且落入阈值时才接受。
- 保留丰富的非文本块顺序；`pruneSession` 沿用官方 `compaction/prune` shadow-price 事件 + `tool/result` replace 事件协议，保证 token 计量与会话重放一致。
- tokenfold 无法把结果压到阈值以内时，自动回退到与官方一致的 head/middle/tail 裁剪，避免压缩流程卡住。

## 界面

- 输入栏上方状态框（`conversation.input.overlay`）：显示 Tokenfold 标签、已影射 token 与当前上下文占比；点击打开右侧统计面板。
- 右侧栏「Tokenfold」Tab（`sidebar.right.pane.tab` + `.title`）：显示当前上下文 token、模型窗口、压缩触发次数、工具结果替换次数、影射 token 合计、替换后字符合计与最后事件 seq。
- 统计数据来自会话投影 `tokenfoldStats`，由 `compaction/prune` 与 `tool/result` replace 事件纯函数折叠得到，不依赖插件内存。

## 配置

在 `cordis.patch.yml` 对本插件行设置 `config`：

- `enabled`：总开关，默认 `true`。
- `thresholdChars` / `headChars` / `tailChars`：默认 4096 / 2048 / 1024。
- `minChars` / `maxInputChars`：送入 tokenfold 的文本长度区间，默认 1024 / 1048576。
- `preset`：`conservative` / `balanced` / `aggressive`，默认 `balanced`。
- `foldedRepresentation`：是否显式启用 JSON 列折叠，默认 `false`。
- `timeoutMs` / `maxOutputBytes`：CLI 子进程超时与输出上限，默认 4000 / 4194304。
- `fallbackToHeadTail`：无法达标时是否回退官方裁剪，默认 `true`。
- `verifyDecode`：每次压缩后调用 `tokenfold decode` 逐字节校验，默认 `false`。
- `cliPath`：自定义 CLI 路径，默认使用插件自带的 `node_modules/tokenfold`。
- `budgetEnabled` / `budgetWatch`：主动预算监听开关，默认 `true` / `true`（preset 隔离组内设为 `false` 以避免重复注册）。
- `budgetRatio` / `budgetTokens` / `budgetFallbackTokens`：默认 0.25 / 0（按窗口比例）/ 250000。
- `logStats`：记录压缩统计，默认 `false`。

## 边界

- tokenfold 的收益取决于数据形态：重复日志与结构化 JSON 压缩明显，散文、独特堆栈可能无下降。
- 默认仅无损，不启用可逆裁剪、本地 retrieval store 或 Select v3 本地模型。
- 会话级摘要由 `compaction-basic` 执行，属于有损语义压缩；两者配合才能把 600K 会话长期控制在 25% 窗口内。
- 要恢复官方基线，禁用本插件并重新启用 `tool-result-pruner` 与 `compaction-basic` 的默认配置即可。
