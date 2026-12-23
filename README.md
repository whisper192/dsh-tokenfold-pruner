# dsh-tokenfold-pruner

把 [tokenfold](https://github.com/snchimata/tokenfold) 作为本地无损压缩引擎，嵌入 DeepSeek Harness 官方 `ctx.toolResultPruner` 服务。

配套官方基线：`@deepseek-ai/dsh-compaction-basic`（会话级上下文压缩）与 `@deepseek-ai/dsh-compaction-tool-result-pruner`（官方工具结果裁剪协议与默认预算）。本插件只替换工具结果这一层，不修改官方包。

## 为什么需要它

官方 `toolResultPruner` 只对超长工具结果做 head/middle/tail 字符裁剪，丢失中间信息。tokenfold 针对日志与结构化 JSON 做本地、确定性、可精确解码的模板折叠，无损保留全部字段值。两者在数据形态上互补：结构化输出优先走 tokenfold，无法达标时回退官方裁剪。

`ctx.toolResultPruner` 在 DSH 中不是注册表，而是单一 Cordis Service，且 `dsh-compaction-basic` 同步调用 `pruneSession()`。本插件提供同名服务，并完整复刻官方的 replay-safe 事件协议（`compaction/prune` shadow-price + `tool/result` replace）。

## 安装

在 DSH 插件管理页添加本地目录，或使用 profile 命令：

```sh
dsh plugin --profile <name> add dsh-tokenfold-pruner
```

安装后 `npm install` 会拉取固定版本 `tokenfold@0.7.0`（Node.js 22+）。插件行 `dsh-tokenfold-pruner` 启用后，patch 会关闭顶层 `tool-result-pruner` 行，并替换 `preset-standard` / `preset-ptc` / `preset-cordis` 中隔离 `compaction` 组里的官方 pruner 行。

## 工作方式

1. 超过 `thresholdChars`（默认 8192 Unicode 码点）的工具结果文本进入 `pruneContent()`。
2. 每个文本块经 `spawnSync` 调用本地 `tokenfold compress --fidelity lossless --preset balanced --quiet`；JSON 自动识别为 `--format json`，其余为 `--format text`。
3. 仅当输出严格更短且总文本落入 `thresholdChars` 时接受；非文本块顺序保持不变。
4. 若 tokenfold 无法把结果压到阈值以内，回退到与官方一致的 head/middle/tail 裁剪，避免压缩流程卡住。
5. `pruneSession()` 对每个被替换节点追加 `compaction/prune`（使用 `ctx.tokenMeter.estimateMessage` 定价）和 `tool/result` 替换事件（`surfaceOp.replace` + `sourceEventSeqs`）。

## 配置

在 profile 的 `cordis.patch.yml` 对本插件行设置 `config`：

```yaml
- id: dsh-tokenfold-pruner
  config:
    thresholdChars: 8192
    headChars: 4096
    tailChars: 1024
    minChars: 1024
    maxInputChars: 1048576
    preset: balanced          # conservative | balanced | aggressive
    timeoutMs: 4000
    maxOutputBytes: 4194304
    foldedRepresentation: false
    fallbackToHeadTail: true
    verifyDecode: false       # 每次额外调用 tokenfold decode 逐字节校验
    cliPath: ''               # 自定义 CLI 路径，默认使用插件自带 bin
    logStats: false
```

## 测试

```sh
npm install
node test/adapter.test.mjs
```

覆盖短输出跳过、无损折叠、未达标回退、replay-safe 事件对、富文本块顺序。

## 边界与回滚

- 收益取决于数据形态：重复日志和结构化 JSON 压缩明显，散文与独特堆栈可能无下降。
- 默认仅无损，不启用可逆裁剪、本地 retrieval store 或 Select v3 本地模型。
- 回滚：禁用 `dsh-tokenfold-pruner` 行，重新启用 `tool-result-pruner` 行及三个预设中对应的官方 pruner 行，或从 profile 移除本 bundle。

## 许可

MIT。tokenfold 引擎为其各自许可（Apache-2.0）。
