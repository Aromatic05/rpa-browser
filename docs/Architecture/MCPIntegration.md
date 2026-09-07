# MCP 集成

## 概述

MCP 是外部程序/模型调用 browser tools 的 HTTP JSON-RPC surface。它不拥有第二套浏览器执行器，也不属于 Control 管理面。

## Ownership

```text
app/agent/src/entrypoints/mcp.ts
    process composition

@rpa/workspace
    Workspace 组合 McpControl

@rpa/mcp
    schema / catalog / HTTP server / workspace tool runtime

@rpa/executor
    Runner / Context / Runtime execution primitives
```

Control 不 import MCP implementation；Executor 也不反向依赖 MCP。

## Public surface

```text
@rpa/mcp/schema
@rpa/mcp/runtime
@rpa/mcp/server
```

`schema` 暴露 typed inputs/Zod schema；`runtime` 暴露 tool contracts/catalog/control/service/handler registry；`server` 只暴露 HTTP transport factory。

## 调用链

```text
MCP client
  -> POST /mcp
  -> @rpa/mcp/server
  -> schema/tool catalog
  -> Workspace MCP handler
  -> @rpa/runner/runtime
  -> browser/snapshot execution
```

所有工具名保持 `browser.*` namespace；`browser.*` 不是 Action type。

## Workspace scope

Workspace MCP runtime 只消费当前 Workspace 的 `{name,tabs}` 与 Executor 窄 ports。Page 获取通过 WorkspaceTabs 完成，不回退到全局 PageRegistry/WorkspaceRegistry。

`mcp.start / mcp.stop / mcp.status` 是 workspace-scoped Action，由 `packages/agent/workspace/src/aggregate/router.ts` 转交给 `workspace.executor.mcp`。该字段名是兼容 composition slot；实现 owner 为 `@rpa/mcp`。

## Tool policy

`RunnerConfig.mcpPolicy` 控制 tool visibility：`enabledToolGroups / enableTools / disableTools`。`resolveEnabledToolNames` 产生最终可见集合，server 的 `tools/list` 与 handler map 使用同一 policy。

## 约束

- 不新增全局 MCP runtime 单例绕过 Workspace；
- tool handler 不持有 WorkspaceRegistry；
- 不把每个 Step 自动暴露为 MCP tool；
- MCP、Action、Control RPC 是不同 protocol surface；
- MCP 只能经 Executor public facade 进入 Runner/Runtime。
