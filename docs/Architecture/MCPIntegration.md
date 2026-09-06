# MCP 集成

## 概述

MCP 是外部程序/模型调用 browser tools 的 HTTP JSON-RPC surface。它不拥有第二套浏览器执行器，也不属于 Control 管理面。

## Ownership

```text
app/agent/src/entrypoints/mcp.ts
    process composition

@rpa/workspace
    Workspace 持有 executor.mcp

@rpa/executor/mcp
    schema / tool catalog / HTTP server contract

packages/executor/src/runtime/mcp/
    workspace service / control / tool handlers / Step binding
```

Control 不 import MCP implementation。

## Public surface

`@rpa/executor/mcp` 精确导出：

- tool input schemas；
- tool spec catalog；
- `createMcpHttpServer`；
- `resolveEnabledToolNames`；
- MCP handler/result contracts；
- workspace MCP control/service/tool handler factories。

## 调用链

```text
MCP client
  -> POST /mcp
  -> createMcpHttpServer
  -> schema/tool catalog
  -> Workspace MCP handler
  -> Step / runSteps
  -> browser/snapshot executor
```

所有工具名保持 `browser.*` namespace；`browser.*` 不是 Action type。

## Workspace scope

Workspace MCP runtime 只消费当前 Workspace 的 `{name,tabs}`/executor ports。Page 获取通过 WorkspaceTabs 完成，不回退到全局 PageRegistry/WorkspaceRegistry。

`mcp.start / mcp.stop / mcp.status` 是 workspace-scoped Action，由 `packages/workspace/src/router.ts` 转交给 `workspace.executor.mcp`。

## Tool policy

`RunnerConfig.mcpPolicy` 控制 tool visibility：`enabledToolGroups / enableTools / disableTools`。`resolveEnabledToolNames` 产生最终可见集合。

## 约束

- 不新增全局 MCP runtime 单例绕过 Workspace；
- tool handler 不持有 WorkspaceRegistry；
- 不把每个 Step 自动暴露为 MCP tool；
- MCP、Action、Control RPC 是不同 protocol surface。
