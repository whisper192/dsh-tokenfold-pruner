# dsh-tokenfold-pruner

把 [tokenfold](https://github.com/snchimata/tokenfold) 作为本地无损压缩引擎，嵌入 DeepSeek Harness 官方 `ctx.toolResultPruner` 服务，并在模型窗口 **25%** 处主动启动预算控制与会话级压缩。

配套官方基线：`@deepseek-ai/dsh-compaction-basic`（会话级上下文压缩）与 `@deepseek-ai/dsh-compaction-tool-result-pruner`（官方工具结果裁剪协议与默认预算）。本插件只替换工具结果这一层，不修改官方包。

## 为什么需要它

官方默认 `compaction-basic` 的 `thresholdRatio = 0.8`，1M 窗口下要到 800K 才触发；600K 的会话一路涨上去既不触发会话压缩，也不触发工具结果裁剪。本插件做两件事：

1. 把三个 preset 中 `compaction-basic` 的触发线前移到 `thresholdRatio = 0.25`（`headroomTokens = 8192`，`retainRatio = 0.12`），达到 25% 窗口即做会话级摘要压缩；
2. 在 `agent/pre-step` 上用 `tokenMeter` 主动测量，达到预算即调用 tokenfold 无损折叠超过 `thresholdChars`（4096 码点）的工具结果，无法达标则回退官方 head/middle/tail 裁剪。

`ctx.toolResultPruner` 在 DSH 中是单一 Cordis Service，且 `dsh-compaction-basic` 同步调用 `pruneSession()`。本插件提供同名服务，并完整复刻官方 replay-safe 事件协议（`compaction/prune` shadow-price + `tool/result` replace）。

## 界面

- 对话输入栏上方出现 **Tokenfold** 状态框，显示已影射 token 与当前上下文占比；点击打开右侧栏 **Tokenfold** Tab。
- 右侧 Tab 显示当前上下文、模型窗口、压缩触发次数、工具结果替换次数、影射 token 合计等，数据来自会话投影 `tokenfoldStats`。

## 安装

在 DSH 插件管理页添加本地目录，或使用 profile 命令：

```sh
dsh plugin --profile <name> add dsh-tokenfold-pruner
```

安装后 `npm install` 会拉取固定版本 `tokenfold@0.7.0` 与 `zod@4.6.6`（Node.js 22+）。插件行 `dsh-tokenfold-pruner` 启用后，patch 会关闭顶层 `tool-result-pruner` 行、替换三个 preset 隔离组中的官方 pruner 行，并前移 `compaction-basic` 阈值。

## 配置

在 profile 的 `cordis.patch.yml` 对本插件行设置 `config`：

```yaml
- id: dsh-tokenfold-pruner
  config:
    budgetEnabled: true       # 主动预算监听
    budgetRatio: 0.25         # 窗口 25% 触发
    thresholdChars: 4096      # 单条工具结果超过此码点才折叠
    preset: balanced          # conservative | balanced | aggressive
    fallbackToHeadTail: true  # 无法达标时回退官方裁剪
    logStats: true
```

会话级摘要压缩的参数在 preset 的 `compaction` 组内 `compaction-basic` 行：`thresholdRatio: 0.25`、`headroomTokens: 8192`、`retainRatio: 0.12`、`auto: true`。

## 测试

```sh
npm install
node test/adapter.test.mjs
```

覆盖短输出跳过、无损折叠、未达标回退、replay-safe 事件对、富文本块顺序。

## 边界与回滚

- 收益取决于数据形态：重复日志和结构化 JSON 压缩明显，散文与独特堆栈可能无下降。
- 默认仅无损，不启用可逆裁剪、本地 retrieval store 或 Select v3 本地模型。
- 会话级摘要由 `compaction-basic` 执行，属于有损语义压缩；两者配合才能把长会话稳定控制在 25% 窗口以内。
- 回滚：禁用 `dsh-tokenfold-pruner` 行，重新启用 `tool-result-pruner` 行及三个预设中对应的官方 pruner 与 `compaction-basic` 默认配置，或从 profile 移除本 bundle。

## 许可

MIT。tokenfold 引擎为其各自许可（Apache-2.0）。
