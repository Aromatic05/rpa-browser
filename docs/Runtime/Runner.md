# Runner / Step 执行状态机

## 定位

Runner 位于 `packages/agent/runner/src/`，是所有 Step 的统一执行 ABI。MCP、DSL、Replay、Task runner 最终都依赖同一个 Step executor，而不是各自直接调用 Playwright。

Runner 同时拥有 `runner/dsl/` 的 **Runner-backed DSL adapter**：`createDslTaskRunner` / `createRunnerDslStepExecutionPort` / `runDslWithRunner` / `runDslSourceWithRunner`。这些 adapter 依赖 DSL core；DSL core 本身只看 `StepExecutionPort`，不反向依赖 Runner。

相关 public API：

```text
@rpa/runner/runtime
@rpa/runner/steps
@rpa/runner/session
@rpa/runner/recovery
@rpa/runner/dsl
@rpa/runner/plugin
@rpa/executor/checkpoint
@rpa/executor/trace
```

## 核心对象

### StepsQueue

```ts
{
  items: StepUnion[]
  cursor: number
  closed: boolean
}
```

Queue 可以动态 push；closed 后不再接受新 Step。

### ResultPipe

每个完成的 Step 追加：

```ts
{
  runId
  cursor
  stepId
  ok
  data?
  error?
  ts
}
```

ResultPipe 支持 poll/wait，不要求一次性等整个 run 完成。

### SignalChannel

支持：

```text
halt
suspend
continue
flush
checkpoint
```

signal 带时间与 priority，runner 在安全边界消费。

### Checkpoint

Task runner checkpoint：

```ts
{
  runId
  workspaceName
  status
  cursor
  updatedAt
}
```

这里的 checkpoint 是 task cursor/status，不是 Workflow Procedure/Recovery artifact。

## Run status

```text
running
  | suspend
  v
suspended
  | continue
  v
running

running/suspended
  -> completed
  -> failed
  -> halted
```

`halted` 用于显式 halt 或 runner shutdown；`failed` 表示执行失败终态。

## 单 Step 执行链

`executeStepWithRuntimeContracts` 的顺序：

```text
Step
 -> resolve previous Step refs
 -> inject resolveId / StepResolve
 -> resolve Entity Rules selection
 -> find executor by StepName
 -> execute
 -> mark PageSession dirty if operation may mutate page
 -> StepResult
```

每个阶段都可以返回明确错误；不存在“解析失败就直接拿 selector 跑”的兜底。

## StepResolve

持久 Step 可以只保存 `resolveId`，运行时从 `stepResolves` 注入 `StepResolve`。

规则：

- `resolve` 与 `resolveId` 不能同时存在；
- 只有明确支持 resolve 的 StepName 可以使用 resolveId；
- 缺失 resolve bundle 返回 `ERR_BAD_ARGS`；
- 空 resolve hint 不算合法 resolve。

真正执行交互时，当前 V2 action executor 最终把精确 `nodeId/selector` 交给 Snapshot canonical target resolver。

## Entity Rules selection

Step 可携带 `entityRules` 控制。Runner 在 executor 前调用 `resolveStepEntityRulesExecution`：

- invalid -> `ERR_BAD_ARGS`；
- provider unavailable -> `ERR_NOT_FOUND`；
- 成功后把 provider/resolver 放进 execution context。

Entity Rules selection 是显式 runtime contract，不是 query 失败后的隐藏 fallback。

## Step result dependency

Step args 可以引用本次 run 前面 Step 的结果。`resolveStepArgsRefs` 只读取当前 run local result map。

这意味着：

- 不跨 run 读取旧 result；
- 缺失引用必须失败；
- runId 改变时 trace cache 中的 runner result cache 也重置。

## PageSession dirty

Runner 根据 StepName/args 判断操作是否可能改变页面。执行完成后，可能产生 World mutation 的 Step 会把当前 PageSession 标记为 dirty：

```text
step effect
 -> Page changed
 -> PageSession dirty
 -> next observation/query refreshes
```

Dirty mark 失败只写日志，不改变已经发生的 Step 事实。

## Step events / sinks

每个 Step 产生：

```text
step.start
step.end
```

Sink 失败使用 `Promise.allSettled` 隔离；observability failure 不能让 Automation 本身失败。

## Task Runner Control

`packages/agent/runner/src/task/control.ts` 把 Action `task.run.*` 映射为长期 TaskRunState：

```text
runId
workspaceName
status
queue
pipe
signals
checkpoint
stepResolves
checkpoints
completion
transition serializer
```

主要 Action：

- `task.run.start`
- `task.run.push`
- `task.run.poll`
- `task.run.checkpoint`
- `task.run.halt`
- `task.run.suspend`
- `task.run.continue`
- `task.run.flush`
- `task.run.resume`

Run transition 被 `serializeRunTransition` 串行化，避免 control action 同时修改 status/checkpoint。

## Workspace execution ownership

`task.run.start` 必须先取得 Workspace execution lease：

```text
acquireWorkspaceExecution(workspace, task.run.start)
```

lease 直到真实 execution promise settled 才释放。

因此：

- suspend 不等于释放 workspace；
- halt signal 发出后，正在执行的 browser Step 仍需收尾；
- runner stop 会等待所有 run completion 后清空 runtime。

## Durable Task checkpoint

RunnerControl 使用 `TaskCheckpointStore` 持久化：

```text
runId
workspaceName
status
cursor
nextSeq
lastAckSeq
updatedAt
```

写入失败会恢复内存中旧 checkpoint，不把“内存已更新、磁盘没更新”当作成功。

注意：这仍不是 DSL Program continuation image。Task cursor restore 与 retained debugger continuation 是两套不同能力。

## Workflow Recovery

Runner 可以加载 Workflow Recovery checkpoint snapshot，并在 Step failure 后：

```text
failure
 -> candidate filtering
 -> match triggers
 -> priority/budget
 -> run recovery body
 -> optional retry original Step
 -> fold result
```

Recovery body 仍通过 DSL/Step 执行，不建立第二套 browser action engine。

## Plugin host

`RunnerPluginHost` 提供 Step executor registry/hotreload seam。Runner 通过 `pluginHost.getExecutors()` 找 executor，因此缺失 executor 会明确 `ERR_NOT_FOUND`。

`RunStepsHostDeps` 不依赖 concrete `RunnerPluginHost`，只消费 `StepExecutorRegistryPort#getExecutors()`。Hotreload host 是 composition implementation，不进入 Runner ABI；这避免 `run_steps_types -> hotreload -> plugin_entry -> executor registry -> run_steps` 的依赖闭环。

## 关键不变量

1. Step 是唯一 execution ABI，不是 Extension 跨端协议。
2. Queue/pipe/signal 属于一个 run，不能跨 run 偷状态。
3. execution lease 必须覆盖真实 effect 收尾。
4. sink/log failure 不改变业务执行结果。
5. resolve/entity rules failure 不做 selector fallback。
6. Workflow checkpoint 与 Task checkpoint 不混用。
7. Task runner durable cursor 不等价于 Program debugger continuation。

## 测试入口

重点测试位于：

```text
app/agent/tests/integration/runner/
app/agent/tests/integration/runtime/workspace_execution_lease.test.ts
```
