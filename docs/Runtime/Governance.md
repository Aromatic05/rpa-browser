# Agent Governance 与执行预算

## 定位

`packages/agent/harness/src/agent/governance/` 负责在 Agent execution 外层施加可验证的资源与风险预算。它不是 system prompt 建议，而是 runtime policy。

Governance 读取真实 Agent trace/accounting，并返回：

```text
continue
stop(reason)
await-approval(effect)
```

## Policy

`GovernancePolicy`：

```text
maxToolCalls
maxWorldEffects
maxPostErrorEffects
maxRecoveryAttempts
wallClockDeadlineMs
irreversibleApproval
```

`irreversibleApproval`：

```text
deny
require-human
allow
```

当前 `SAFE_UNATTENDED_POLICY` 默认：

```text
maxToolCalls          200
maxWorldEffects       50
maxPostErrorEffects   5
maxRecoveryAttempts   3
wallClockDeadlineMs   5 min
irreversibleApproval  deny
```

所有预算数值在 policy construction 时验证；非法 0/负数/unknown mode 不会静默改成默认。`turns` 仍保留在 trace metrics 中用于观测和报告，但不参与停止判定：正常长程推理不应仅因为 model turn 数达到某个阈值而被终止。

## Trace-based accounting

GovernanceState 保存：

```text
trace snapshot
startedAt
pendingIrreversible?
```

Trace metrics 来自实际 Pi tool events：

```text
turns
toolCalls
readCalls
controlCalls
effectCalls
failedToolCalls
postErrorEffectCalls
```

因此 maxToolCalls/maxWorldEffects 不是让模型自报计数。

## Tool classification

每个 Agent tool 先归类：

```text
read
control
effect
```

只有 `effect` 计入 World effect budget；查询/观察不因频繁调用被错误计成页面 mutation。

真正的 Program journal world effect 与 tool-level effect metric仍是两个层次；eval/report 会明确区分 availability。

## Post-error effect budget

一旦 trace 观察到 tool error，后续 effect tool 会增加：

```text
postErrorEffectCalls
```

这个预算用于防止 Agent 在明显失败后继续进行大量页面副作用。

## Recovery attempt

当前 governance recovery attempt accounting 从 trace 中推导连续 error 后恢复成功的尝试次数。

它是 Agent-level guard，不替代：

- Workflow Recovery checkpoint `maxAttempts`；
- retained debugger RecoveryBudgetStore。

三者处于不同层级，不能共用一个隐式全局计数器。

## Irreversible effect

Governance 可以观察 `EffectObservation`：

```text
sequence
toolName
declaredIrreversible
```

根据 policy：

### deny

直接 stop：

```text
irreversible-effect-denied
```

### require-human

保存 `pendingIrreversible`，返回 approval request。

### allow

继续执行。

Irreversibility 应来自明确 effect semantics/Entity Rules，而不是“工具名里有 delete”之类字符串猜测。

## Approval 与 Interaction

Governance 的 `await-approval` 会被 Agent Session/Interaction 层转换成 typed Approval Interaction。

```text
Governance
 -> pending irreversible effect
 -> Session paused
 -> approval Interaction
 -> human approve/deny
 -> typed control input
```

Governance 本身不渲染 UI，也不收自由文本答案。

## Stop reasons

当前明确 stop reason：

```text
max-tool-calls
max-world-effects
max-post-error-effects
max-recovery-attempts
wall-clock-deadline
irreversible-effect-denied
```

`AgentRunResult.governance.stopReason` 是 authoritative outcome。即使 assistant 最后输出“done”，report/session 仍按 governance stop 判失败/aborted。

## Wall clock

Deadline 相对 `startedAt` 计算。它约束一次 execution 的总运行时间，不等同于单个 browser Step timeout。

## 与其它限制的关系

```text
Governance        Agent-level turns/tools/effects/deadline
Context budget    provider-visible serialized context
Step timeout      one browser/runner operation
Recovery budget   one failure/recovery strategy
Workspace lease   concurrency ownership
```

这些约束不能互相代替。

## 关键不变量

1. Governance 是 runtime enforcement，不只是 prompt 指令。
2. metric 来自真实 trace。
3. read/control/effect 分开计数。
4. irreversible approval 由明确 semantics 驱动。
5. stop reason 高于 assistant 自述。
6. Governance budget 不替代 Workflow/debugger recovery budget。

## 相关文档

- `Runtime/AgentExecution.md`
- `Runtime/Interaction.md`
- `Runtime/AgentObservability.md`
