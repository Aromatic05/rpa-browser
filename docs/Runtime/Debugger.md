# Retained DSL Debugger、事务与恢复

## 定位

Debugger 位于 `packages/agent/harness/src/execution/debug/`，建立在 `@rpa/executor/debug` 提供的 DSL debug hook 上。

它不是 UI 附加功能，而是 Program-first execution 的事务/恢复底座。

## Pause model

真实 pause 有四种：

```text
statement
 effect
 barrier
 failure
```

统一携带：

```text
continuationId
location
scope
world
rollbackAnchor?
```

根据 reason 额外带 statement/effect/failure。

### statement

安全的 DSL 语句边界，可用于：

- step into/over/out；
- inspect scope；
- patch current/future statement；
- rewind。

### effect

World effect 执行前后可观测边界。它不一定要求人工授权。

### barrier

显式 commit/approval boundary。普通 `continue` 不能偷偷跨过 barrier；产品 Run 的 Continue/Approve 是明确授权动作。

### failure

真实执行失败后的 retained 状态，可做 inspect/recovery/rollback。

## DslDebugExecutionSession

Session 保持活的 DSL execution image，并提供：

- `waitForPause()`；
- `requestPause()`；
- `requestAbort()`；
- `advance()`；
- `crossBarrier()`；
- query/scope/program/history 读取；
- savepoint/rollback/rewind；
- patch/unpatch；
- recompute；
- recovery；
- export Program execution image。

调用方必须通过当前 `continuationId` 操作，旧 id 不能控制新 pause。

`dsl_session.ts` 只保留 live execution、continuation、savepoint capture、replay 与 active World 刷新等需要同一 mutable retained state 的编排。statement/program patch 的 compile、target/history 判定、durable patch 约束与 rewind-required 规划属于 `execution/debug/patching/`；failure context、frozen World probe 与 retry-original 风险判定属于 `execution/debug/recovery/retained_policy.ts`；checkpoint selection、attempt state、approval barrier 和 recovery body 驱动属于 `execution/debug/recovery/retained_orchestrator.ts`；rewindability、candidate ranking、history projection 和 skip-resume location 属于 `execution/debug/runtime/rewind_policy.ts`；savepoint lookup、effect filtering、physical compensation 与 residual World diff 属于 `execution/debug/transaction/rollback.ts`。Agent-facing retained debugger tools 位于 `execution/debug/tools/retained/`：`read.ts` 只做纯读取，`mutation.ts` 负责 transaction/patch/refresh，`control.ts` 负责 step/continue/abort/barrier，`state.ts` 统一维护 pause/terminal 状态。Runtime 不再持有这层工具协议。以上 operation 都通过显式输入工作，不反向读取整个 execution session。

## WorldView

Harness `world/` 把当前浏览器状态投影成可 pin/describe/diff 的 `WorldView`。

Debugger 的核心安全条件不是“代码 cursor 一样”，而是：

```text
expected World lineage == current World lineage
```

如果页面被用户/其它执行修改，advance/commit/rehydrate 可以返回 conflict/recompute_required。

## Effect journal

每个 effect 记录：

```text
sequence
step/effect descriptor
world before
action result
world after
semantic risk
compensation relation
```

这份 journal 是 rollback/recovery 的事实依据。

## Transaction

每个 debug transaction 有：

```text
id
baseline WorldView
current WorldView
savepoints[]
effectCount
```

Savepoint 保存：

```text
id
name?
effectSequence
world descriptor
```

内部 savepoint 可以在 later stage promote 成用户/调试可见 savepoint。

## Rollback

Rollback 结果不是 boolean，而是明确状态：

```text
restored(noop)
restored(physical_verified)
compensated
partial
blocked
conflict
not_found
```

### logical/noop

如果 savepoint 以后没有 effect 且 World 未漂移，可以直接 restored/noop。

### physical compensation

对可补偿 effect：

```text
effects since savepoint
 -> compensation planner
 -> execute inverse/compensation
 -> recapture World
 -> verify residual diff
```

只有实际 World 恢复并验证成功才叫 restored/compensated。

### blocked

可能原因：

- effect 需要 compensation；
- World drift；
- compensation executor unavailable；
- compensation unavailable。

不能把“内存 cursor 回去了”写成 rollback success。

## Rewind

Rewind 面向程序位置而不是单纯 effect sequence：

1. 找该 statement 的历史执行；
2. 计算 candidate savepoint；
3. rollback 到候选 World；
4. 重建 DSL scope/frame；
5. 回到 statement pause。

如果 World 无法恢复，结果为 blocked/conflict。

## Program patch

Debugger 支持对 current/future statement 做 patch：

- compile patch；
- validate；
- 判断目标是否已执行；
- 未执行可直接 patch；
- 已执行需要 rewind plan；
- materialize patched source。

Patch 是结构化 Program change，不是替换整个 prompt。

## Value provenance / recompute

Debug provenance store 记录变量值来自：

- input；
- query；
- compute；
- loop；
- checkpoint output 等。

当 World 已变化时，effect logical target 可能需要 recompute。成功 recompute 后产生新的 effect/barrier pause；失败要显式返回 query error。

## Recovery budget

Recovery 不是无限重试。`RecoveryBudgetStore` 对 failure/option 控制 budget；超过预算后 option 变为 blocked。

## Workflow Recovery integration

Human-taught Workflow Recovery 通过 executor checkpoint runtime snapshot 进入 retained debugger：

```text
failure pause
 -> select recovery with ordinary runner semantics
 -> execute recovery body in SAME retained transaction
 -> optional retry
 -> recovered / failed / needs_approval
```

这里强调 SAME transaction：不能启动第二个 runSteps transaction 让 effect journal 断裂。

## Durable continuation image

Debugger 可导出 JSON-safe ProgramExecutionImage：

- main source；
- active pause；
- scope/frames；
- transaction/effect journal；
- debug options；
- checkpoint/runtime closure 等恢复所需状态。

Rehydrate 前必须 pin 当前 World 并与 image 中 descriptor 比较。不同则 `ERR_CONTINUATION_WORLD_CONFLICT`。

## Agent debug tools

Paused debugger 有专用 tool policy。工具只能在当前 pause 上做允许的 inspect/repair/control；不能因为进入 debugger 就重新开放任意 browser mutation。

## 关键不变量

1. continuationId 是 pause capability，旧 id 不得复用。
2. rollback success 必须对应真实 World 恢复。
3. barrier 不被普通 continue 静默跨越。
4. patch 已执行语句需要 rewind，不改历史假装没执行。
5. recovery 在同一 transaction 中运行。
6. continuation restore 先校验 World。
7. recovery/repair 有预算上限。

## 相关源码

```text
packages/agent/harness/src/execution/debug/
packages/agent/harness/src/execution/continuation/
packages/agent/harness/src/world/
packages/agent/executor/src/dsl/debug/
```

## 进一步阅读

- `Runtime/WorldView.md`
- `Runtime/Continuation.md`
