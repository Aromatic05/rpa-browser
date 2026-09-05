# 运行时架构

## 概述

本文描述当前 `app/agent` 装配出的 workspace runtime，包括 Action 路由、RuntimeWorkspace、browser session、MCP/Agent service 与执行 ownership。Package 依赖本身见 [Packages.md](./Packages.md)。

## 1. Action 路由

Action contract 由 `@rpa/control/actions` 提供，Agent 运行时 dispatcher 位于 `packages/executor/src/runtime/actions/`。

### 1.1 Envelope

- `v === 1`。
- 顶层 runtime address 只允许 `workspaceName`。
- 顶层禁止 `scope/workspaceId/tabToken/tabName/tabId/windowId/chromeTabNo`。
- payload 禁止 `scope/workspaceId/tabToken/tabId`。
- `payload.tabName` 是具体 workspace action 的业务参数，可以存在。
- 顶层 `workspaceName` 与 `payload.workspaceName` 不能同时存在。

### 1.2 Route classification

`classifyActionType` 先区分 command/reply/event。command 再由 `classifyActionRoute` 路由：

- 明确的 control command（如 `workspace.*` lifecycle、`workflow.*` lifecycle）进入 control plane。
- `tab.* / record.* / play.* / dsl.* / checkpoint.* / entity_rules.* / task.run.* / mcp.* / agent.*` 进入 workspace route。
- 其他 command 若显式带 `workspaceName`，进入 workspace route；否则进入 control route。
- 顶层与 payload 同时声明 workspaceName 时为 invalid。

Extension 侧保留自己的 browser-adapter classifier；两侧通过 routing integration tests 锁定共同 Action 的一致性，而不是依赖源码共址。

## 2. RuntimeWorkspace

`RuntimeWorkspace` 定义在 `packages/executor/src/runtime/workspace/workspace.ts`：

```text
RuntimeWorkspace
├── name
├── workflow
├── browserSession
├── tabs
├── record
├── dsl
├── checkpoint
├── entityRules
├── runner
├── mcp
├── agent
├── router
├── state
├── executionOwner
├── executionLease
├── createdAt
└── updatedAt
```

关键不变量：

- `workspace.name === workflow.name`。
- Browser lifecycle 由 workspace-owned `browserSession` 管理。
- Workspace execution 通过 `executionOwner/executionLease` 做互斥 ownership；record/play/task/dsl 等不能无条件并发修改同一 workspace。
- `mcp` 与 `agent` 是独立 `WorkspaceService`，没有额外的 `serviceLifecycle` 聚合对象。

## 3. WorkspaceRouter

`packages/executor/src/runtime/workspace/router.ts` 只负责 workspace command 前缀转发，不承担 control-plane lifecycle：

```text
tab.*          -> TabsControl
record.*       -> RecordControl
play.*         -> RecordControl
dsl.*          -> DslControl
checkpoint.*   -> CheckpointControl
entity_rules.* -> EntityRulesRuntime
task.run.*     -> RunnerControl
mcp.*          -> McpControl
agent.*        -> Agent control adapter
```

未支持的 workspace action 返回结构化 unsupported failure。

## 4. Browser session 与 tabs

Browser primitive 位于 `@rpa/browser`，workspace-level browser lifecycle glue 位于 `@rpa/executor`：

```text
@rpa/browser
    BrowserContext / CDP / PageRegistry primitives
        ^
        |
@rpa/executor/runtime/browser
    WorkspaceBrowserSession / lifecycle
        ^
        |
RuntimeWorkspace.tabs
```

`WorkspaceTabs` 负责业务 tab identity 与 Page binding：

- 创建/关闭/切换 tab identity。
- 等待或创建真实 Page binding。
- 维护 active tab。
- 接受 Extension lifecycle report/ping/reassign。

Extension background 产生 binding name，并通过 Action 生命周期将浏览器 tab 绑定到 workspace；Agent 不再提供 `tab.init`。

## 5. MCP service

协议/schema/server implementation 归属 `@rpa/control/mcp`；workspace tool binding 与 service lifecycle 归属 `@rpa/executor/runtime/mcp`。

```text
app/agent/src/entrypoints/mcp.ts
    -> workspace.mcp.start()
    -> createWorkspaceMcpService
    -> createWorkspaceMcpRuntime
    -> @rpa/control/mcp createMcpHttpServer
    -> createWorkspaceToolHandlers
    -> Step / runSteps
```

`WorkspaceMcpRuntime` 只需要缩窄的 workspace `{name, tabs}`，不会持有全局 WorkspaceRegistry/PageRegistry。端口通过 `PortAllocator` 按 `(workspaceName, serviceName)` 分配。

## 6. Agent service

Agent runtime 归属 `@rpa/harness`。`app/agent/src/entrypoints/composition.ts` 负责把：

- model settings
- credential resolver
- governance
- session/report storage
- auth/redaction

组合为 `createWorkspaceAgentFactory`，再由 RuntimeWorkspace 持有 workspace-scoped `agent` service/control。

`app/agent` 不实现 Agent loop 本身。

## 7. Execution ownership

`packages/executor/src/runtime/workspace/execution_coordinator.ts` 是 workspace 执行互斥边界。需要产生真实 browser/workflow side effect 的 operation 必须通过 workspace execution lease，而不是各自维护互不知情的 busy flag。

典型 owner：

- record
- play/replay
- DSL run
- task/Agent run
- authoring takeover

这使 Stop/Pause/Resume、workflow lifecycle 与 destructive mutation 能基于统一 ownership 判断。

## 8. 代码位置

```text
app/agent/src/entrypoints/
├── agent.ts
├── composition.ts
├── control.ts
└── mcp.ts

packages/control/src/
├── actions/
├── control/
└── mcp/

packages/browser/src/runtime/

packages/executor/src/
├── runtime/
│   ├── actions/
│   ├── browser/
│   ├── control/
│   ├── execution/
│   ├── mcp/
│   ├── service/
│   └── workspace/
├── runner/
├── dsl/
├── workflow/
├── recording/
├── checkpoint/
└── snapshot/

packages/harness/src/
├── loop/
├── conversation/
├── execution/
├── continuation/
├── service/
└── workbench/
```

## 9. 关键回归测试

- `app/agent/tests/integration/actions/classify_discipline.test.ts`
- `app/agent/tests/integration/runtime/workspace_router_boundary.test.ts`
- `app/agent/tests/integration/runtime/workspace_router_aggregate.test.ts`
- `app/agent/tests/integration/runtime/workspace_browser_session_boundaries.test.ts`
- `app/agent/tests/integration/mcp/legacy_guard.test.ts`
- `scripts/__tests__/package_architecture.test.mjs`

这些测试分别锁定 Action routing、workspace aggregate、browser-session ownership、MCP legacy 边界和 package DAG。
