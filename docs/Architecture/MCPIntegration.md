# MCP 集成

## 概述

MCP 是外部程序/模型调用 browser tools 的 HTTP JSON-RPC surface。它只负责 protocol/schema/tool registry 与 workspace-scoped tool binding，不拥有独立浏览器执行器。

## Ownership

```text
app/agent/src/entrypoints/mcp.ts
    composition / process entry

@rpa/control/mcp
    packages/control/src/mcp/
    schema / tool spec / HTTP MCP server

@rpa/executor/mcp + runtime
    packages/executor/src/runtime/mcp/
    workspace service / tool handlers / Step binding
```

### Protocol layer

`@rpa/control/mcp` 精确导出：

- tool input schemas
- tool spec registry
- `createMcpHttpServer`
- `resolveEnabledToolNames`
- MCP handler/result contracts

它不依赖 executor。

### Runtime layer

`packages/executor/src/runtime/mcp/`：

- `runtime.ts`：workspace MCP runtime 与端口/server 生命周期。
- `service.ts`：包装成 `WorkspaceService`。
- `control.ts`：处理 `mcp.start/stop/status` workspace actions。
- `tool_handlers.ts`：`browser.*` tool -> Step/runtime 调用。

## 调用链

```text
MCP client
  -> POST /mcp
  -> @rpa/control createMcpHttpServer
  -> tools/call schema validation
  -> workspace tool handler
  -> Step / runSteps
  -> browser/snapshot/executor runtime
```

所有工具名保持 `browser.*` namespace；`browser.*` 不是 Action type。

## Workspace scope

MCP service 属于 workspace。`createWorkspaceMcpRuntime` 只接收：

```ts
{ name: string; tabs: WorkspaceTabs }
```

Page 获取通过 `WorkspaceTabs.awaitTabPage` 等 workspace-owned port 完成，不回退到全局 PageRegistry。

`mcp.start / mcp.stop / mcp.status` 必须走 workspace route 并带顶层 `action.workspaceName`。

## Tool policy

`RunnerConfig.mcpPolicy` 控制 tool visibility：

- `enabledToolGroups`
- `enableTools`
- `disableTools`

最终 tool list 由 `resolveEnabledToolNames` 过滤；文档列出的工具不代表运行时一定启用。

## 开发入口

```bash
pnpm mcp
pnpm mcp:hot
```

可执行入口：`app/agent/src/entrypoints/mcp.ts`。

## 约束

- 不新增全局 MCP server/runtime 单例绕过 workspace。
- 不让 `@rpa/control` 反向 import executor。
- 不让 tool handler 直接持有全局 WorkspaceRegistry/PageRegistry。
- 不把每个 Step 自动暴露为 MCP tool；tool surface 必须显式注册 schema 与 handler。
- MCP 与 Action/Control RPC 是不同协议 surface，只共享 executor。
