# `@rpa/runner` Step 执行与 TaskRun 包

## 定位

`@rpa/runner` 是 Automation Step execution、TaskRun state machine、PageSession behavior、Workflow Recovery adapter、Runner-backed DSL adapter 与 executor plugin host 的 owner。它复用 `@rpa/executor` 提供的 DSL/Checkpoint/Rules/Snapshot/Execution substrate，但 Executor 不反向依赖 Runner。

直接依赖：

```text
executor   script   shared   snapshot   workflow
    \        |        |         |         /
                         runner
```

## Public facade

```text
@rpa/runner/runtime
@rpa/runner/steps
@rpa/runner/session
@rpa/runner/recovery
@rpa/runner/dsl
@rpa/runner/plugin
```

### `runtime`

统一 Step/run ABI：`RunStepsDeps`、queue/result/signal、单 Step runtime adapter、`runSteps` / `runStepList`、TaskRun control、Task checkpoint store、Runner scope 与 Step event summary。

### `steps`

物理 Step executors 与 executor registry，包括 browser interaction、snapshot/query/entity/checkpoint/compute 等。Step 数据协议本身仍归 `@rpa/script/steps`。

### `session`

PageSession 的行为层：refresh/capture、entity view/query/reveal、projection baseline 与 dirty semantics。低层 `PageSnapshotSessionStore` / Entry / Capture contract 仍归 `@rpa/executor/session`。

### `recovery`

把 `FailedCtx`、PageSession world 与 DSL body adapter 接到 `@rpa/executor/checkpoint` 的通用 Recovery selection/execution service。

### `dsl`

Runner-backed `StepExecutionPort` 与 streamed DSL task adapter。DSL core 仍归 `@rpa/executor/language`，不反向依赖 Runner。

### `plugin`

`RunnerPluginHost` 与 hot-reload seam。Host 只实现 `StepExecutorRegistryPort`，不进入 `RunStepsHostDeps` 的 concrete contract。

## Source structure

```text
src/
├── runtime/      RunSteps contracts、Workspace binding、queue/result/signal、scope、page binding primitive
├── session/      PageSession behavior
│   └── entity/   business Entity view / lookup / query / target resolution
├── recovery/     FailedCtx + Recovery adapters
├── task/         TaskRun control/state/persistence、single-Step adapter、runSteps orchestration、execution closure
├── steps/        physical Step executors
├── dsl/          Runner-backed DSL adapters
├── hotreload/    plugin entry / host
├── page/         low-level visible-text helper
└── public/       six exact facades
```

一级依赖保持单向：

```text
runtime
  ↑
session
  ↑
recovery
  ↑
task
  ↑
steps

Dsl       -> runtime + task
hotreload -> runtime + steps
recovery  -> page + runtime + session
steps     -> page + runtime + session + task
```

其中 `runtime/binding.ts` 是 Steps 与 PageSession 共享的 Workspace/Page binding primitive，不放在 `steps/helpers`，避免 `session <-> steps` 反向依赖。Runner production source graph 与一级子域 graph 都必须无环。

`task/step_execution.ts` 是唯一单 Step orchestration：resolve refs、StepResolve 注入、Entity Rules selection、executor registry dispatch 与 PageSession dirty 都在这里完成。`task/run_steps.ts` 只编排 queue/checkpoint/recovery run loop；nested checkpoint executor 可以向下调用 `task/step_execution.ts`，但禁止重新 deep-import `task/run_steps.ts`。

`task/control.ts` 的 Start/Resume 共享同一个 run activation owner：queue/channel/state 构造、runtime 注册、初始 `running` checkpoint 持久化、持久化失败回滚与 `runSteps` launch 都只在 `activateRun` 完成。Start/Resume 自己只负责各自的输入校验与 checkpoint 构造，禁止复制一套 lifecycle wiring；内存 checkpoint 与 durable checkpoint 必须从 activation 起保持同一状态。

## Dependency boundary

Runner 只通过 Executor public facade 消费下层能力：

```text
@rpa/executor/context
@rpa/executor/execution
@rpa/executor/language
@rpa/executor/checkpoint
@rpa/executor/rules
@rpa/executor/session
@rpa/executor/projection
@rpa/executor/trace
```

禁止 deep-import `packages/agent/executor/src/*`。Executor manifest 不声明 `@rpa/runner`，形成硬单向边。

`task/run_closure.ts` 不从 Workspace aggregate 偷取 Checkpoint/Workflow storage service。RunSteps 通过 consumer-owned `checkpointProvider` 按需读取 live Checkpoint，通过 `workflowProvider` 只获得 runtime closure 真正需要的 DSL asset lookup；后者在 Executor 侧也收窄为 `CheckpointRuntimeWorkflowPort = Pick<Workflow, 'get'>`。显式注入 `request.checkpoints` 且没有 Workflow asset 时不要求这些完整 service。`bindRunStepsWorkspace` 只在 production composition 将 Workspace capability 适配进来。禁止通过 `as unknown as` 等类型绕过重新解释 Workspace；需要的新能力必须先进入正式 public contract 或 consumer port。

## PageSession split

PageSession 被明确分成两层：

```text
@rpa/executor/session
  PageSnapshotSessionStore / Entry / Capture / Selection

@rpa/runner/session
  refresh / query / reveal / dirty / projection baseline
  entity/ -> view -> lookup -> query/target business Entity runtime
```

这避免低层 Snapshot Session storage 反向依赖 Step execution，同时允许 Runner 在 Step 完成后维护 World freshness。

## Plugin build ownership

Runner plugin source 位于：

```text
packages/agent/runner/src/hotreload/entry.ts
```

`app/agent` 仍拥有 `.runner-dist/plugin.mjs` / `.runner-hot/` 这类应用 build output，只把 source entry 指向 Runner package。`chokidar` 与 `esbuild` 依赖归 Runner，而不是 Executor。

## Workspace composition

当前 `WorkspaceExecutor` 为兼容仍保留 `runner: RunnerControl` 字段。它是 Workspace 的 control composition bucket，不表示 Runner implementation 属于 Executor package；`@rpa/workspace` 直接依赖 `@rpa/runner`。

## 关键不变量

1. Executor 不依赖 Runner。
2. Runner 不 deep-import Executor implementation。
3. 所有真实 Automation Step effect 共享同一 `runSteps` / Step executor boundary。
4. Step protocol/serialization 属于 Script；Runner 只拥有执行。
5. DSL core 与 Checkpoint recovery core 不反向依赖 Runner adapter。
6. PageSession store contract 位于 Executor 下层，PageSession behavior 位于 Runner。
7. public API 只通过六个精确 facade 暴露。
8. TaskRun Start/Resume 共享唯一 activation lifecycle；内存状态与持久 checkpoint 不允许双轨初始化。
9. Runner 只能使用正式 Workspace context 与显式 consumer ports；Checkpoint/Entity Rules 等可选能力禁止通过类型强转从 concrete Workspace 偷渡。

## 相关文档

- `docs/Runtime/Runner.md`
- `docs/Contract/StepProtocol.md`
- `docs/Runtime/Checkpoint.md`
- `docs/Runtime/Dsl.md`
- `docs/Runtime/Snapshot.md`
- `docs/Architecture/Packages/Executor.md`
- `docs/Architecture/Packages/Workspace.md`
