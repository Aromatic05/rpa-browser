# 架构总览

## 概述

`rpa-browser` 当前同时有两个结构视角：

1. **部署结构**：`app/agent` 与 `app/extension` 是最终应用。
2. **领域/运行时结构**：核心能力位于 `packages/{core,agent,extension}/*`，通过单向 package DAG 组合。

Automation 的主执行模型仍是：

```text
observe/query -> compute -> transact -> commit / rollback
```

具体到浏览器场景：

```text
Browser primitives
    -> Snapshot structural model
    -> Script QueryPlan / SemanticBindings
    -> Workflow / Checkpoint
    -> Step / runtime execution
    -> Agent Harness / Workbench
```

Package ownership 与依赖限制见 [Packages.md](./Packages.md)。

## 代码分层

```text
app/extension
    └─ 浏览器侧 Action transport、content surface、Annotator、Automation Workbench

app/agent
    └─ agent / mcp / control entrypoints 与 composition

packages/agent/harness
    └─ Agent loop、model、conversation、session、continuation、debug、workbench

packages/agent/executor
    └─ DSL linker/runtime、runner/Step、workflow、recording、checkpoint、MCP execution

packages/agent/workspace
    └─ 单 Workspace aggregate、BrowserSession、BrowserContext/CDP、PageRegistry、tabs/router

packages/core/snapshot
    └─ canonical observation、relation/locator indexes、control/form/table structural model

packages/core/script
    └─ syntax/AST、QueryPlan、SemanticBindings、Entity Rules control、compute/effect semantics

packages/agent/control
    └─ WorkspaceRegistry、global lifecycle、Action dispatch、Control RPC

packages/core/shared
    └─ Action/Control contract、route/transport、config、logging、security、storage primitives
```

`app/*` 可以组合多个 package；任何 `packages/{core,agent,extension}/*` 不得依赖 `app/*`。

## Automation 模型

### Snapshot

Snapshot 是 canonical browser observation，不是 Agent prompt dump。它负责稳定 identity、scope、relation、locator、control/form/table structural model；runtime/semantic 层只能基于公开 Snapshot contract 构建上层事实。

### Script / Entity Rules

`@rpa/script` 拥有语言本身的 syntax/query/compute/effect semantics，也拥有只依赖 canonical Snapshot 的 Entity Rules QueryPlan、SemanticBindings 与 step-level control。跨端 Annotator/Entity presentation DTO 位于 `@rpa/shared`；artifact persistence、PageSession 与 runtime integration 位于 `@rpa/executor`。

### Executor

`@rpa/executor` 是当前执行强连通分量的 owner：

```text
DSL compile/link/runtime
    -> Step
    -> runSteps
    -> browser operations / snapshot / transaction effects
```

Workflow、Recording、Checkpoint 与 workspace runtime 当前也位于此包；它们保留独立内部目录，待依赖进一步单向化后继续拆包。

### Harness

`@rpa/harness` 建立在 executor 之上，负责 Agent loop、conversation、continuation、debug/recovery 与 interaction runtime；durable Session lifecycle 由 `@rpa/session` 持有，Workbench backend 由 `@rpa/workbench` 持有。它不负责浏览器 primitive 的实现。

## 产品交互

产品形态固定为 **Browser + 右侧 Automation Workbench**：

- Script / Chat 是核心 document。
- Run / Procedure / Recovery / Page Knowledge 是按需 document。
- Agent / Build 是 Composer mode，不是顶层页面。
- Teach / Annotate 是 authoring operation，不是独立 runtime。
- Run 展示真实 Program/Runtime 状态，不伪造百分比进度。

详见 [AgentProductInteraction.md](./AgentProductInteraction.md) 与 [AgentProductUI.md](./AgentProductUI.md)。

## Workspace / Workflow

- `workspaceName === workflowName` 是当前运行时不变量。
- Workspace 是 runtime aggregate，维护 browser session、tabs、record/dsl/checkpoint/entityRules/runner/mcp/agent controls 与执行 ownership。
- Workflow 是 workspace-scoped artifact persistence boundary；artifact identity 与运行时对象分离。

详见 [RuntimeArchitecture.md](./RuntimeArchitecture.md)、[WorkflowLifecycle.md](./WorkflowLifecycle.md) 与 `docs/Runtime/Workflow.md`。

## MCP 与 Control

- MCP：标准 HTTP JSON-RPC tool surface，工具以 `browser.*` 命名。
- Action：Extension 与 Agent 之间的产品/生命周期协议。
- Control RPC：本地调试控制通道，可启用 Control Eval。

三者共享同一 executor，不各自实现浏览器执行器。
