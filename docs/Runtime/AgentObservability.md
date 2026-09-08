# Agent Trace、Report 与 Context/Cache 可观测性

## 定位

Agent-level observability 位于：

```text
packages/agent/harness/src/agent/trace/
packages/agent/harness/src/execution/report/
packages/agent/harness/src/agent/tools/context/
```

它与 executor `TraceProtocol` 不同：

```text
Executor Trace   一个 Step 内部的 page/locator/keyboard 原子操作
Agent Trace      一个 Agent run 的 model turns / tools / World revisions / usage
Agent Report     settled Agent run 的版本化、可序列化总结
```

## AgentTraceCollector

Trace 数据模型与 collector implementation 分离：`trace/contracts.ts` 定义 `AgentTraceSnapshot` / `AgentToolTrace` / `AgentWorldRevision`，`trace/collector.ts` 只负责从 Pi event 累积这些 contract。Product-visible stream event 则由 `execution/activity_contracts.ts` 定义；collector 只依赖这个窄 event contract，不反向依赖整个 Agent execution result model。


Collector 直接订阅 Pi `AgentEvent`。

记录：

```text
turn count
tool start/update/end
tool classification
redacted args
world before/after
failed tool
post-error effects
provider usage
context account
```

Tracing callback failure 不影响 Agent execution。

## Tool trace

`AgentToolTrace`：

```text
toolCallId
toolName
classification
args (already redacted)
startedAt/endedAt
isError
worldBefore/worldAfter
```

### Sensitive action args

即使普通 key-based redaction 没命中，以下工具还有专门 value mask：

```text
browser.fill.value
browser.type.text
browser.select_option.values
```

之后再通过通用 RedactionPolicy。

## World revision

Agent tool 前后可读取：

```text
pageEpoch
captureRevision
freshness: missing | dirty | navigation | fresh
```

这不是完整 Snapshot dump，只是足够判断一次 tool 与 World lineage 的关系。

## Model usage

每个 assistant `turn_end` 若 provider 返回 Usage，累积：

```text
requests
inputTokens
outputTokens
cacheReadTokens
cacheWriteTokens
totalTokens
costUsd
```

Report 再计算：

```text
promptCacheReadRatio = cacheRead / (input + cacheRead)
```

如果 provider 未暴露 usage，则字段缺失；不能写一串 0 假装测到了。

## Context accounting

`AgentContextAccountant` 测量**真正 provider-visible serialized context**：

```text
system prompt
+ AgentMessage[]
+ tool schemas
```

默认 hard cap：

```text
8,000,000 serialized chars
```

每 turn 记录：

```text
chars
bytes
exceededBudget?
```

并维护 last/peak。

### Before-tool projection

执行一个 tool 前还可以测量：

```text
current context + projected messages
```

用于防止一次巨大 tool result 直接把后续 provider request 推过预算。

## Tool result size policy

普通 tool result 默认最多：

```text
256,000 visible chars
```

特例：

```text
browser.snapshot         96k
browser.query            48k
browser.capture_resolve  32k
browser.get_content      32k
error                    16k default
```

超限不是简单 `substring`：会结构化缩减 JSON，并优先保留 follow-up resolution 所需 identity 字段，例如：

```text
nodeId
contentRef
resolveId
tabName
businessTag
entityId
pageEpoch/captureRevision
```

输出 envelope 明确标记：

```text
truncated
reason
limitChars
originalChars/Bytes
visibleChars/Bytes
content
```

这样模型知道自己看到的是有界投影，不把截断结果当完整事实。

## Merge

多段 Agent trace 可以 merge：

- metrics 相加；
- tool 按 startedAt 排序；
- args 再 redaction；
- context accounts merge；
- model usage累加。

用于一次执行跨多个 internal phase 时形成单一 report。

## AgentRunReport

Schema：

```text
rpa.agent.run-report/1
```

主要字段：

```text
run provider/model/executionMode
terminal
toolMetrics
world revisionsObserved
toolCalls
effects
programs
savedArtifacts
context?
modelUsage?
generatedAt?
```

### Terminal truth

Report terminal 优先级：

1. governance stop -> aborted + `ERR_AGENT_GOVERNANCE_STOP`；
2. governance pending approval -> paused；
3. latest Program status；
4. 没 Program 时才使用普通 Agent text success。

因此 assistant 文本不能覆盖 governance/program failure。

## Program effect availability

Program-first 且每个 Program 都提供 effect journal 时：

```text
availability = program-journal
```

记录：

- worldEffectCalls；
- failed world-changing effects；
- compensation effects；
- complete records。

其它路线：

```text
availability = not-exposed
worldEffectCalls = null
```

不是 0。

## Report privacy

Report builder 再做一层 key-based secret redaction，并记录：

```text
redactedPaths[]
```

Tool args 已在 trace collector 裁剪，但 report persistence 仍不相信上游一定安全。

## Product diagnostics

Legacy Product diagnostics 可以展示 bounded：

- context last/peak；
- cache/token usage；
- tool metrics；
- repair metrics。

普通 Chat/Run 不把这些数字常驻 UI；它们属于 Developer/diagnostics surface。

## 关键不变量

1. Agent trace 与 executor atomic trace 分层。
2. 未测到的 metric 用 absent/null，不写 0。
3. tool result 截断保留 identity 并显式标记 truncated。
4. report 再次 redaction。
5. governance/program truth 高于 assistant 自述。
6. context measurement基于 provider-visible serialization，而不是估算 message 数量。
7. cacheRead ratio 只在 provider usage 可用时成立。

## 相关文档

- `Contract/TraceProtocol.md`
- `Runtime/AgentExecution.md`
- `Runtime/Governance.md`
- `Development/AgentEvaluation.md`
