# Agent Evaluation Harness

## 定位

Agent eval 位于：

```text
packages/agent/harness/src/execution/evaluation/
```

公开 API 统一从 `@rpa/harness/evaluation` 进入；`@rpa/harness/execution` 不再 re-export benchmark/corpus/fault/analysis contract。

它用于可重复比较：

```text
program
vs
react-baseline
```

以及故障注入、恢复策略和上下文/Token/World effect 指标。它不是普通 unit test 的替代品，而是 Agent 行为实验框架。

## Versioned scenario

当前 contract version：

```text
AGENT_EVAL_SCENARIO_CONTRACT_VERSION = 1
```

Scenario：

```ts
{
  version
  id
  name
  description?
  modes[]
  trials
  task
}
```

未知版本应该拒绝，避免不同 schema 的实验结果被错误横向比较。

## AgentEvalTask

```text
id
prompt
provider
model
input?
systemPrompt?
prepare(mode, trialIndex)?
verify(result, mode, trialIndex)
```

### External verifier

`verify` 是任务成功的权威，不使用 `result.text` 自述作为 ground truth。

例如浏览器任务应检查真实 World/fixture state；model 说“完成”但页面没变仍然失败。

## Trial / mode

`runAgentEvalScenario` 对每个 mode 逐次执行 trial：

```text
mode program
  trial 0
  trial 1
  ...
mode react-baseline
  trial 0
  trial 1
```

默认顺序执行，避免共享 workspace/browser trial 互相干扰。

## Corpus

Corpus：

```text
id/version/description
entries[] = scenario + runner
```

一个 corpus 可以混合：

- fixture world；
- real browser page；
- Workspace Agent runner。

Filter 支持 scenario query、mode、trial override。

## Deterministic seed

Corpus 有 base seed，并按：

```text
seed + scenario id + trial index
```

派生 trial seed。报告记录全部 trialSeeds。

确定性序列化会去掉：

```text
generatedAt
durationMs
```

并排序 key，使同 seed + deterministic fixture 的报告可 byte-compare。

## Metrics

### Base

```text
turns
toolCalls
readCalls
controlCalls
effectCalls
failedToolCalls
postErrorEffectCalls
taskSuccess
recoverySuccess
durationMs
```

### Repair

```text
rewindCalls
rollbackCalls
patchCalls
recomputeCalls
refreshCalls
```

### World effects

区分：

```text
toolEffectCalls
worldEffectCalls
failedWorldChangingEffects
compensationEffects
```

如果某执行路线不能暴露真实 Program journal：

```text
availability = not-exposed
value = null
```

不能用 0 假装“没有 effect”。

### Context

Provider-visible：

```text
peakChars/Bytes
lastChars/Bytes
availability
```

### Model usage

当 provider 报告 usage 时：

```text
requests
input/output tokens
cacheRead/cacheWrite tokens
totalTokens
promptCacheReadRatio
costUsd
```

不可观测仍使用 null + explicit availability。

## Aggregate

`aggregate.ts` 按 mode 计算：

- success rate；
- recovery rate；
- context/tool/effect distribution；
- latency；
- model/cache usage 等。

最终 corpus report 同时保留 per-run 和 aggregate，避免只看一个平均分。

## Fault framework

`execution/evaluation/faults/` 支持故障 World/scenario/policy：

```text
fault world
fault matrix
scenario
policy runner
semantic expectation
```

用于验证：

- Program-first 的 rewind/rollback/repair；
- ReAct baseline 的重试行为；
- irreversible/recovery budget 等策略。

故障注入必须可复现且与真实 verifier 分开。

## Analysis

`execution/evaluation/analysis/` 提供：

- bootstrap/record pairing；
- failure classification；
- report rendering；
- benchmark analysis。

分析只消费 eval report，不修改原始 run 事实。

## CLI / reports

Eval CLI 可以：

- 选 scenario；
- 选 mode；
- 指定 trials/seed；
- 写 deterministic JSON report；
- 根据 all-mode pass/fail 返回进程 exit code。

Corpus exit code 只有在**至少执行了一个 report 且所有执行 scenario/mode 通过**时为 0。

## 评估纪律

1. 同一任务两种 mode 使用相同 fixture/preparation。
2. 成功由 external verifier 判定。
3. unknown metric 用 null，不写 0。
4. 报告记录 provider/model/seed/scenario version。
5. shared browser/workspace trial 不并发。
6. deterministic report 排除 wall clock noise。
7. 不用短小 trivial task 代表长程 Agent 稳定性；长程场景还需要观察 context/cache/repair/effect。

## 相关源码

```text
packages/agent/harness/src/execution/evaluation/contracts.ts
harness.ts
corpus.ts
metrics.ts
aggregate.ts
report.ts
faults/
analysis/
cli.ts
```

## 进一步阅读

- `docs/Runtime/AgentObservability.md`
- `docs/Runtime/Governance.md`
