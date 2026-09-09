# 运行时架构

## 概述

当前 Agent runtime 的核心 ownership 是：

```text
shared          protocol contract
  ^
executor        execution capabilities
  ^
workspace       one Workspace aggregate
  ^
control         Workspace collection / control plane
  ^
app/agent       process composition root
  ^
app/launcher    outer process supervisor
```

Package DAG 见 [Packages.md](./Packages.md)。

Extension Workbench 不进入上面的 backend ownership DAG：`@rpa/ex-workbench` 是浏览器侧 typed projection/UI runtime，`app/extension` 只做浏览器宿主、transport 与 mount lifecycle。ordinary `<all_urls>` content Workbench 是 low-authority surface，不拥有 credential，也不拥有 Approval/Recovery 的最终高风险授权语义；这些能力通过 extension-owned trusted route 重读 authoritative backend state 后执行。content-side privileged mutation 还要求真实浏览器 user activation，page script synthetic event 不能成为 runtime command authority。

## 1. Action contract 与 routing

Action 单一协议源是 `@rpa/shared/action`：

- envelope；
- request/fixed-event catalog；
- command/reply/event classification；
- control/workspace route classification；
- failure/reply contract。

Extension 与 Agent 不再维护两份 catalog/classifier。

Control 的 `packages/agent/control/src/actions/dispatcher.ts` 消费该 contract：

```text
Action
  -> shared envelope/classify
  -> control route
     or workspace route
```

Global lifecycle 由 `packages/agent/control/src/workspace/control.ts` 处理；workspace-scoped action 先由 Control 找到 `Workspace`，再调用该 Workspace 的 router。

## 2. Workspace aggregate

`Workspace` 定义在 `packages/agent/workspace/src/aggregate/runtime.ts`：

```text
Workspace
├── name / workflow
├── tabs
├── executor
│   ├── browser
│   ├── record / dsl / checkpoint
│   ├── entityRules / runner / mcp
├── agent
├── router
└── execution state/lease
```

关键不变量：

- `workspace.name === workflow.name`；
- Workspace 显式持有 executor；
- Workspace 不知道 Registry；
- executor 不知道完整 Workspace aggregate。

## 3. Control plane

`packages/agent/control/src/workspace/registry.ts` 持有多个 Workspace：

```text
WorkspaceRegistry
├── Workspace A
├── Workspace B
└── activeWorkspaceName
```

Control-owned lifecycle：

```text
workspace.list/create/setActive/close
workflow.list/create/open/rename/saveAs/resetDefault
log.ext
```

Control 不 import executor；需要 stop/state guard 时只调用 `@rpa/workspace/runtime` facade。

## 4. WorkspaceRouter

`packages/agent/workspace/src/aggregate/router.ts` 是单 Workspace prefix forwarder：

```text
tab.*          -> TabsControl
record/play.*  -> RecordControl
dsl.*          -> DslControl
checkpoint.*   -> CheckpointControl
entity_rules.* -> EntityRulesRuntime
task.run.*     -> RunnerControl
mcp.*          -> McpControl
agent.*        -> Agent control adapter
```

非 tab executor handler 收到的是：

```text
ExecutorActionInput
  -> ExecutorWorkspaceContext
```

该 context 由 `toExecutorWorkspaceContext(workspace)` 构造，不含 Registry。

## 5. Browser session

BrowserSession 与底层 BrowserContext/CDP/PageRegistry/reload primitive 都由 `@rpa/workspace` 持有，实现位于 `packages/agent/workspace/src/browser/`。

应用级 `app/agent/src/host/workspace_factory.ts` 通过 `@rpa/workspace/browser` 创建 workspace-specific BrowserSession，再交给 `createWorkspace` 聚合。

Action WebSocket transport 归 `@rpa/shared/server`；Extension 对端归 `@rpa/shared/client`。BrowserSession 不认识 WorkspaceRegistry，只接受：

- 当前 Workspace 的 tab lookup/reset callbacks；
- Action dispatch；
- generic reply/broadcast projection callbacks。

## 6. MCP

MCP schema/tool catalog/HTTP server 与 workspace binding 属于独立 `@rpa/mcp` package：

```text
packages/agent/mcp/src/{schema,tools,server,runtime}/
```

调用链：

```text
Workspace.executor.mcp   # compatibility composition slot
 -> @rpa/mcp runtime/service
 -> createMcpHttpServer
 -> workspace tool handlers
 -> @rpa/runner/runtime
 -> Step / runSteps
```

MCP 只拿当前 Workspace 的窄 ports，不知道全局 Registry；Executor 不反向依赖 MCP。

## 7. Agent service

Agent loop/model/session/workbench 属于 `@rpa/harness`。`app/agent/src/host/agent.ts` 创建 `WorkspaceAgentFactory`，由 `@rpa/workspace` 持有 workspace-scoped agent service/control。

## 8. Execution ownership

`packages/agent/executor/src/runtime/execution/workspace.ts` 是 execution lease primitive。它操作 `ExecutorWorkspaceContext`，统一拒绝同一 Workspace 上不兼容的 record/play/dsl/task side effect。

Control 做 destructive lifecycle 前，通过 Workspace facade 调用这一 ownership 检查。

## 9. 应用 composition

```text
app/launcher/src/
├── dev.ts
├── product.ts
└── process.ts

app/agent/src/
├── entrypoints/
│   ├── agent.ts
│   ├── control.ts
│   └── mcp.ts
└── host/
    ├── agent.ts
    ├── runtime.ts
    ├── lifecycle.ts
    └── workspace_factory.ts
```

`runtime.ts` 是 Agent/MCP 共用的 Host composition root；`workspace_factory.ts` 负责 BrowserSession 与 Workspace 的具体装配。外层 `app/launcher` 只管理进程，不进入 domain composition。package 层不通过互相反向依赖完成 composition。

## 10. 关键回归测试

- `app/agent/tests/integration/actions/classify_discipline.test.ts`
- `app/agent/tests/integration/runtime/workspace_router_boundary.test.ts`
- `app/agent/tests/integration/runtime/workspace_router_aggregate.test.ts`
- `app/agent/tests/integration/runtime/workspace_browser_session_boundaries.test.ts`
- `app/agent/tests/integration/agent/workspace/workspace_owner_guard.test.ts`
- `scripts/__tests__/package_architecture.test.mjs`
