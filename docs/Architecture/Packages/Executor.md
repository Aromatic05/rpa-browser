# `@rpa/executor` 自动化执行内核

## 定位

`@rpa/executor` 提供 Workspace 内部可组合的执行能力。它拥有 Step/Runner、DSL runtime、record/replay、workflow persistence、MCP tool runtime、browser-session execution glue 等，但**不拥有 WorkspaceRegistry，也不拥有完整 Workspace aggregate**。

直接依赖：

```text
browser
platform
script
semantics
snapshot
shared
   \ | /
 executor
```

`executor` 不依赖 `workspace`、`control` 或 `harness`。

## 一级子系统

```text
runner/      Step 执行器、run state、trace、checkpoint recovery
recording/   录制、增强、回放
runtime/     browser session、execution context/service、MCP workspace service
mcp/         MCP schema/tool catalog/HTTP server
context.ts   Workspace 向 executor 暴露的窄执行上下文
dsl/         link、emit、runtime、debug bridge
snapshot/    PageSession、projection、Entity Rules runtime adapter
workflow/    artifact persistence/transaction
checkpoint/  checkpoint provider adapter
public/      package facade
```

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

runtime/mcp/
  runtime.ts
  service.ts
  control.ts
  tool_handlers.ts
```

上层 Workspace 持有 `executor.mcp`；Control 不反向 import MCP implementation。

## Execution ownership

`runtime/execution/workspace.ts` 提供统一 execution lease primitive。它只操作 `ExecutorWorkspaceContext`，因此可以拒绝 record/play/dsl/task 等对同一 Workspace 的并发 side effect，而不需要知道 Registry。

## 关键不变量

1. executor 不 import control/workspace/harness。
2. executor 不做 Workspace lookup。
3. 所有真实 Automation effect 最终进入统一 Step/execution boundary。
4. Snapshot/semantics 不反向依赖 executor。
5. Workflow persistence 不持有 Browser/Page runtime object。
6. MCP/browser handlers 通过显式 ports 获取当前 Workspace 资源，不扫描全局 registry。

## 相关文档

- `docs/Runtime/Runner.md`
- `docs/Runtime/BrowserSession.md`
- `docs/Runtime/WorkspaceAndTab.md`
- `docs/Runtime/Dsl.md`
- `docs/Runtime/Recording.md`
- `docs/Runtime/Replay.md`
- `docs/Runtime/Workflow.md`
- `docs/Contract/MCPProtocol.md`
