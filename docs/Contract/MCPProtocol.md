# MCP 协议

## 概述

MCP 是 workspace-scoped 的 HTTP JSON-RPC tool protocol。Protocol/server/schema 归 `@rpa/control/mcp`，tool 到 Step/runtime 的绑定归 `@rpa/executor`。

实现边界：

- `packages/control/src/mcp/server_runtime.ts`
- `packages/control/src/mcp/schemas.ts`
- `packages/control/src/mcp/tool_registry.ts`
- `packages/executor/src/runtime/mcp/tool_handlers.ts`
- `packages/executor/src/runtime/mcp/runtime.ts`
- `app/agent/src/entrypoints/mcp.ts`

## Transport

每个 workspace MCP service 通过 PortAllocator 获得端口：

- 默认 allocator base：`17600`
- 可通过 `RPA_RUNTIME_PORT_BASE` 修改 base
- allocator 会跳过占用端口
- `(workspaceName, serviceName)` 在生命周期内保持同一 allocation

HTTP server 默认：

```text
host: 127.0.0.1
MCP path: /mcp
health path: /health
```

可覆盖：

```text
RPA_MCP_HOST
RPA_MCP_PATH
RPA_MCP_HEALTH_PATH
```

`GET /health` 返回 transport/mcpPath；`POST /mcp` 接收 MCP JSON-RPC message。

## MCP requests

当前 server 处理 SDK schema：

```text
initialize
tools/list
tools/call
```

`tools/list` 返回当前 workspace runtime policy 允许的 tool specs。

`tools/call`：

1. 验证 tool name/arguments。
2. 找到显式注册 handler。
3. handler 转为 Step/runtime operation。
4. 返回 MCP `content:[{type:'text', text: JSON.stringify(compactResult)}]`。

未知 tool 返回 `ERR_UNSUPPORTED`。

## Compact result

普通成功：

```json
{"ok":true,"data":{}}
```

无 data：

```json
{"ok":true}
```

失败：

```json
{"ok":false,"error":{"code":"ERR_BAD_ARGS","message":"..."}}
```

`browser.batch` 保留多 result 数组；其他 tool 使用第一个 canonical result data。

默认错误不会返回内部 details；`RPA_MCP_DEBUG` 才允许附带 details。

## Tool registry

工具必须同时有：

1. `packages/control/src/mcp/schemas.ts` 输入 schema。
2. `packages/control/src/mcp/tool_registry.ts` tool spec。
3. `packages/executor/src/runtime/mcp/tool_handlers.ts` workspace handler。

不允许因为某 StepName 存在就自动暴露 tool。

所有 browser tool 保持 `browser.*` namespace，例如：

```text
browser.goto
browser.click
browser.snapshot
browser.query
browser.batch
```

`browser.*` 不是 Action request type。

## Workspace scope

`createWorkspaceMcpRuntime` 只消费缩窄 workspace：

```ts
{ name: string; tabs: WorkspaceTabs }
```

它不持有全局 WorkspaceRegistry/PageRegistry。Tool 需要 Page 时通过 workspace-owned tab ports 获取；缺失 tab/active tab 时返回明确错误，不扫描别的 workspace 作为 fallback。

MCP service lifecycle 通过 workspace Action：

```text
mcp.start
mcp.stop
mcp.status
```

这些都是 workspace-scoped command，要求顶层 `action.workspaceName`。

## Policy

`RunnerConfig.mcpPolicy` 决定可见工具：

```text
enabledToolGroups
enableTools
disableTools
```

`resolveEnabledToolNames` 产生最终集合，server 的 `tools/list` 与 handler map 使用同一 policy。

## 与其他 surface 的关系

- Action：Extension/Product/browser lifecycle message protocol。
- MCP：外部 tool discovery/call protocol。
- Control RPC：本地调试/eval 控制通道。

它们共享 executor，但不是别名关系。

## 禁止事项

- 禁止恢复一个绕过 RuntimeWorkspace 的全局 MCP runtime。
- 禁止让 `@rpa/control` import executor。
- 禁止 tool handler 直接持有全局 PageRegistry/WorkspaceRegistry。
- 禁止把 Control RPC method 塞入 `tools/list`。
- 禁止依赖 root/app hoist 提供 MCP runtime dependency。
