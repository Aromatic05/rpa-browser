# `@rpa/executor` 自动化执行内核

## 定位

`@rpa/executor` 提供 Workspace 内部可组合的执行能力。它拥有 Step/Runner、DSL runtime、record/replay、workflow persistence、MCP tool runtime、PageSession 与浏览器 effect primitive，但**不拥有 BrowserSession、WorkspaceRegistry，也不拥有完整 Workspace aggregate**。

直接依赖：

```text
script   snapshot   shared
   \       |       /
          executor
```

`executor` 不依赖 `workspace`、`control` 或 `harness`。

## 一级子系统

```text
runner/      Step 执行器、run state、trace、failure/recovery adapter
recording/   录制、增强、回放
runtime/     execution context/ports、Action adapters、Trace tools、Page binding lifecycle
mcp/         MCP schema/tool catalog/HTTP server
dsl/         link、emit、runtime、debug bridge、frozen execution closure
snapshot/    PageSession、projection、annotator/performance snapshot adapter
rules/       Entity Rules provider、matching、page capture、presentation、step selection semantics
workflow/    artifact persistence/transaction
checkpoint/  provider/store、recovery service、procedure runtime
public/      package facade
```

一级 production domain 已经形成明确 DAG；`A -> B` 表示 A 依赖 B：

```text
checkpoint -> workflow
rules      -> workflow
dsl        -> checkpoint/rules/workflow
snapshot   -> rules
runtime    -> checkpoint/dsl/rules/workflow
runner     -> checkpoint/dsl/rules/runtime/snapshot/workflow
recording  -> dsl/rules/runner/runtime/snapshot/workflow
mcp        -> runner/runtime
public     -> package 内各实现 domain
```

`workflow` 是当前 Executor 内部最低层持久化 domain。禁止重新引入 `checkpoint -> dsl`、`runtime -> runner`、`snapshot -> runtime/workflow` 等反向边；整个 Executor 文件图与上述一级 domain 图都由 repo-contract 锁定。

Recording 内部同样按职责分层：`recording/capture/lifecycle.ts` 统一持有跨 tab recorder runtime 的启停、pending event drain、normalization/enhancement quiescence，以及 `recording` workspace state 的 enter/leave；`recording/capture/control.ts` 持有 `record.event` Action ingress（tab/page resolution、binding fallback、pipeline input）；`recording/checkpoint/control.ts` 整体持有 `checkpoint.record.start/stop/get/cancel/save` 的 Procedure/Recovery 人工录制 workflow；`recording/replay/control.ts` 持有 `play.start/stop`、active replay、preflight、`playing` state、progress/failure/cancel event projection 与 finalize，`recording/replay/runtime.ts` 持有 Replay Step 执行核心；`recording/artifacts.ts` 统一 Recording artifact identity/list projection，`recording/control_input.ts` 只放共享 Action 输入校验。总 `recording/control.ts` 只委托 capture/checkpoint/replay，并保留 ordinary `record.start/stop/get/save/load/clear/list` lifecycle/CRUD。

Runner 内部继续分层：`runner/run_steps_types.ts` 只拥有 run/queue/result/signal/execution contracts；`runner/run_channels.ts` 持有 StepsQueue、ResultPipe、SignalChannel 的 waiter、priority 与 wake-up 行为；`runner/run_closure.ts` 把 Workspace/Workflow 中本次 run 可达的 Recovery/Procedure/Entity Rules/resolve assets 物化成 canonical frozen execution closure；`runner/run_steps.ts` 只消费这些 primitives/closure，负责 Step execution、checkpoint/recovery 与 run orchestration。`runner/run_state.ts` 持有 in-memory TaskRun state、status assertions、transition serialization、workspace execution lease settlement 与 halted checkpoint construction；`runner/run_launch.ts` 持有一次 TaskRun 的 `runSteps()` promise lifecycle、terminal projection、failure callback 与最终 lease settlement；`runner/run_persistence.ts` 包装 `checkpoint_store.ts`，持有 lazy load、Checkpoint→TaskRunCheckpoint 转换、flush rollback 与 persisted identity lookup。`runner/control.ts` 只组合这些语义到 Action routing、run registry 与 shutdown coordination。`runner/control.ts` 和 `runner/dsl/task_runner.ts` 直接依赖 channel owner，不再通过 `run_steps.ts` 借道获取运行通道实现。普通 Step executor 也只依赖 `run_steps_types.ts`；只有 checkpoint executor 因 nested procedure execution 需要真实调用 `executeStepWithRuntimeContracts`，保留对 `run_steps.ts` 的 runtime 边。

`runtime/trace` 提供 Page/Locator/A11y trace tools 与 sinks/hooks；它是 Runner 下层的 execution infrastructure。Runner 可以消费 trace，`runtime` 不反向 import Runner。`runtime/execution/page_mutation.ts` 同样属于 Page lifecycle，而不是 run state。

DSL 与 Executor integration runtime / Runner 都保持单向关系：`dsl` 只定义 `StepExecutionPort` 并执行语言语义；`runtime/dsl.ts` 拥有 `dsl.*` Action adapter，`runner/dsl` 实现普通 Runner-backed port。禁止 `dsl -> runtime/runner`；允许 `runtime/runner -> dsl`。

Checkpoint 的纯 Program contract（`Checkpoint` / `CheckpointProvider` / serialization validation）属于 `@rpa/script/checkpoint`；Executor 只拥有运行时执行与 Workflow adapter。

Checkpoint core 不依赖 DSL implementation。`checkpoint.save` 的 Action adapter 位于 `runtime/checkpoint.ts`，因为它需要调用 DSL validation；`rpa.dsl-runtime-closure` 的物化、解析与 resolver hydration 位于 `dsl/runtime/closure.ts`。Checkpoint recovery 只消费 `CheckpointRecoveryRuntime` 中冻结的 body/resolve maps 与 `RecoveryBodyExecutor` port。

`rules/` 不属于 Snapshot。它消费 `@rpa/snapshot` 的 canonical structural model 与 `@rpa/script` 的 semantic/query model，并通过 `workflow/` 读取持久 Entity Rules artifact；`runtime/entity_rules.ts` 才负责把该能力适配成 Action handler。PageSession 需要保存 Entity Rules execution result，因此 `snapshot/` 只允许依赖 `rules/contracts.ts`，不允许反向依赖 Rules implementation、Runtime、Runner 或 Workflow。

`checkpoint/recovery` 是与 Runner 无关的恢复服务，只消费 `RecoveryWorldProbe` / `RecoveryBodyExecutor` ports；`runner/recovery` 把 `FailedCtx`、PageSession world 与 DSL body runtime 适配给该服务。Checkpoint domain 不反向 import Runner。
## ExecutorWorkspaceContext

`packages/executor/src/runtime/context.ts` 是向上的反转边界。Executor handler 接收：

```text
ExecutorActionInput
├── action
└── workspace: ExecutorWorkspaceContext
```

Context 只包含执行所需 ports/state，例如 tabs、browserSession、checkpoint、entityRules、mcp 与 execution lease；不存在 WorkspaceRegistry、active workspace 或 global lifecycle。

完整 `Workspace` 由 `@rpa/workspace` 持有，并通过 `toExecutorWorkspaceContext` 映射下来。

## Public facade

Executor 没有 package 根 export。主要 subpath：

```text
@rpa/executor/context
@rpa/executor/execution
@rpa/executor/runner
@rpa/executor/steps
@rpa/executor/workflow
@rpa/executor/language
@rpa/executor/recording
@rpa/executor/session
@rpa/executor/rules
@rpa/executor/mcp
```

不存在 `@rpa/executor/workspace` 或 `@rpa/executor/browser`。Workspace aggregate 与 concrete BrowserSession/PageRegistry 都由 `@rpa/workspace` 持有；executor 只暴露自己声明的执行 ports。

## MCP

MCP schema/tool catalog/HTTP server 与 workspace tool handlers 都归 executor：

```text
mcp/
  schemas.ts
  tool_catalog.ts
  server.ts
  runtime.ts
  service.ts
  control.ts
  tool_handlers.ts
```

上层 Workspace 持有 `executor.mcp`；Control 不反向 import MCP implementation。

## Execution ownership

`runtime/execution/workspace.ts` 提供统一 execution lease primitive。它只操作 `ExecutorWorkspaceContext`，因此可以拒绝 record/play/dsl/task 等对同一 Workspace 的并发 side effect，而不需要知道 Registry。

## PageSession Entity reveal

`@rpa/executor/session` 的 `revealPageSessionBusinessEntity` 是物理 reveal primitive。它接收调用方已经选定的 `Page`，然后沿单一 canonical 链执行：

```text
Page
 -> ensure PageSession / Entity Rules profile
 -> resolve business entity root
 -> canonical node
 -> canonical locator
 -> optional scroll
 -> highlight
```

Executor 不决定当前 tab，也不切换 tab；这些 Workspace identity/active-state 语义属于 `@rpa/workspace`。找不到 root/locator 时返回 stale/unresolved/ambiguous，不读取旧 selector 做 fallback。

## 关键不变量

1. executor 不 import control/workspace/harness。
2. executor 不做 Workspace lookup。
3. 所有真实 Automation effect 最终进入统一 Step/execution boundary。
4. Snapshot/Script 不反向依赖 executor。
5. Workflow persistence 不持有 Browser/Page runtime object。
6. MCP/browser handlers 通过显式 ports 获取当前 Workspace 资源，不扫描全局 registry。
7. Entity reveal 只处理已选定 Page 上的 PageSession/locator 物理解析，不拥有 tab selection。

## 相关文档

- `docs/Runtime/Runner.md`
- `docs/Runtime/BrowserSession.md`
- `docs/Runtime/WorkspaceAndTab.md`
- `docs/Runtime/Dsl.md`
- `docs/Runtime/Recording.md`
- `docs/Runtime/Replay.md`
- `docs/Runtime/Workflow.md`
- `docs/Contract/MCPProtocol.md`
