# `@rpa/executor` 自动化执行内核

## 定位

`@rpa/executor` 提供 Runner/Workspace 可组合的低层 execution substrate。它拥有 DSL runtime、Checkpoint recovery core、Entity Rules runtime、Snapshot/PageSnapshotSession storage、execution context/lease 与 Trace primitive，但**不拥有 BrowserSession、WorkspaceRegistry，也不拥有完整 Workspace aggregate**。

直接依赖：

```text
script   snapshot   shared   workflow
   \       |        |       /
             executor
```

`executor` 不依赖 `workspace`、`control` 或 `harness`。

## 一级子系统

```text
runtime/     execution context/ports、Action adapters、Trace tools、Page binding lifecycle
dsl/         link、emit、runtime、debug bridge、frozen execution closure
snapshot/    PageSession、projection、annotator/performance snapshot adapter
rules/       Entity Rules provider、matching、page capture、presentation、step selection semantics
checkpoint/  provider/store、recovery service、procedure runtime
public/      package facade
```

一级 production domain 已经形成明确 DAG；`A -> B` 表示 A 依赖 B：

```text
dsl        -> checkpoint/rules
snapshot   -> rules
runtime    -> checkpoint/dsl/rules
public     -> package 内各实现 domain
```

`@rpa/workflow` 已从 Executor 抽为独立低层 package。Executor 内部禁止重新引入 `checkpoint -> dsl`、`snapshot -> runtime` 等反向边；整个 Executor package 也禁止依赖 `@rpa/runner`；整个 Executor 文件图与上述一级 domain 图都由 repo-contract 锁定。

Runner 已抽到独立 `@rpa/runner` package；Executor 只向它提供 context/execution/language/checkpoint/rules/session/projection/trace substrate，不反向依赖 Runner。Recording/Replay 则直接同时消费 Runner 与 Executor substrate。

Runner 的内部执行/TaskRun/PageSession/Recovery adapter 结构见 `docs/Architecture/Packages/Runner.md`。

`runtime/trace` 提供 Page/Locator/A11y trace tools 与 sinks/hooks；它是 Runner 下层的 execution infrastructure。`@rpa/runner` 可以消费 trace，Executor runtime 不反向 import Runner。`runtime/execution/page_mutation.ts` 同样属于 Page lifecycle，而不是 run state。

DSL 与 Executor integration runtime / Runner 都保持单向关系：`dsl` 只定义 `StepExecutionPort` 并执行语言语义；`runtime/dsl.ts` 拥有 `dsl.*` Action adapter，`@rpa/runner/dsl` 实现 Runner-backed port。禁止 Executor DSL/runtime 反向依赖 Runner；允许 Runner 消费 `@rpa/executor/language`。

DSL runtime 内部也保持实现与 contract 分离：`dsl/runtime/contracts.ts` 拥有 `RunDslContext`、`StepExecutionPort` 与 expected-world precondition；`step_execution.ts` 拥有 effect/debug/CAS bridge；`run_dsl.ts` 只保留 statement/control-flow/resume interpreter。Credential wrapper 等下层 adapter 只依赖 `contracts.ts`，不反向依赖 interpreter implementation。

Checkpoint 的纯 Program contract（`Checkpoint` / `CheckpointProvider` / serialization validation）属于 `@rpa/script/checkpoint`；Executor 只拥有运行时执行与 Workflow adapter。

Checkpoint core 不依赖 DSL implementation。`checkpoint.save` 的 Action adapter 位于 `runtime/checkpoint.ts`，因为它需要调用 DSL validation；`rpa.dsl-runtime-closure` 的物化、解析与 resolver hydration 位于 `dsl/runtime/closure.ts`。Checkpoint recovery 只消费 `CheckpointRecoveryRuntime` 中冻结的 body/resolve maps 与 `RecoveryBodyExecutor` port。

`rules/` 不属于 Snapshot。它消费 `@rpa/snapshot` 的 canonical structural model 与 `@rpa/script` 的 semantic/query model，并通过 `@rpa/workflow/artifact` / `storage` 读取持久 Entity Rules artifact；`rules/runtime.ts` 只聚合 provider/matcher/execute/executePage。人工 `entity_rules.list/get/save/delete` 与 Annotator Action routing 属于 `@rpa/authoring/entity`，Executor 不再拥有这层 Action handler。PageSession 需要保存 Entity Rules execution result，因此 `snapshot/` 只允许依赖 `rules/contracts.ts`，不允许反向依赖 Rules implementation、Runtime、Runner 或 Workflow。

`checkpoint/recovery` 是与 Runner 无关的恢复服务，只消费 `RecoveryWorldProbe` / `RecoveryBodyExecutor` ports；`packages/agent/runner/src/recovery/` 把 `FailedCtx`、PageSession world 与 DSL body runtime 适配给该服务。Checkpoint domain 不反向 import Runner。
## ExecutorWorkspaceContext

`packages/agent/executor/src/runtime/context.ts` 是向上的反转边界。Executor handler 接收：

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
@rpa/executor/language
@rpa/executor/session
@rpa/executor/rules
```

不存在 `@rpa/executor/workspace` 或 `@rpa/executor/browser`。Workspace aggregate 与 concrete BrowserSession/PageRegistry 都由 `@rpa/workspace` 持有；executor 只暴露自己声明的执行 ports。

MCP schema/tool/runtime 已抽到独立 `@rpa/mcp` package。MCP 直接消费 `@rpa/runner/runtime`，Executor 只提供其需要的 context/runtime substrate。

## Execution ownership

`runtime/execution/workspace.ts` 提供统一 execution lease primitive。它只操作 `ExecutorWorkspaceContext`，因此可以拒绝 record/play/dsl/task 等对同一 Workspace 的并发 side effect，而不需要知道 Registry。

## PageSession Entity reveal

`@rpa/runner/session` 的 `revealPageSessionBusinessEntity` 是 PageSession behavior primitive。它接收调用方已经选定的 `Page`，然后沿单一 canonical 链执行：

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
3. 所有真实 Automation effect 最终进入 `@rpa/runner` 的统一 Step execution boundary。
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
