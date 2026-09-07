# MCP 协议

## 概述

MCP 是 workspace-scoped HTTP JSON-RPC tool protocol。Schema、tool catalog、HTTP server 与 workspace tool binding 归独立 `@rpa/mcp` package；Workspace 为兼容仍在 `executor.mcp` 组合槽位持有 `McpControl`。

实现边界：

- `packages/agent/mcp/src/server/http.ts`
- `packages/agent/mcp/src/schema/schemas.ts`
- `packages/agent/mcp/src/tools/catalog.ts`
- `packages/agent/mcp/src/tools/handlers/factory.ts`
- `packages/agent/mcp/src/runtime/workspace.ts`
- `packages/agent/mcp/src/runtime/service.ts`
- `app/agent/src/entrypoints/mcp.ts`

## Transport

每个 Workspace MCP service 通过 PortAllocator 获得端口。HTTP server 默认监听 localhost，提供 `/mcp` 与 health endpoint；运行配置仍由当前 Runner/环境配置决定。

Server 处理 SDK request：

```text
initialize
tools/list
tools/call
```

`tools/call` 流程：

1. 验证 tool name/arguments；
2. 找到显式注册 handler；
3. handler 转为 Step/runtime operation；
4. 返回 MCP compact result。

未知 tool 返回结构化 unsupported error。

## Tool registry

工具必须同时具有：

1. `packages/agent/mcp/src/schema/schemas.ts` 输入 schema；
2. `packages/agent/mcp/src/tools/catalog.ts` tool spec；
3. `packages/agent/mcp/src/tools/handlers/factory.ts` workspace handler。

不允许因为某 StepName 存在就自动暴露 tool。

## Workspace scope

MCP runtime 只消费当前 Workspace 的窄 ports。需要 Page 时通过 WorkspaceTabs 获取；缺失 tab/active tab 时明确失败，不扫描别的 Workspace。

MCP service lifecycle 通过 workspace Action：

```text
mcp.start
mcp.stop
mcp.status
```

这些 command 要求顶层 `action.workspaceName`，由 Control 选择 Workspace，再由 WorkspaceRouter 转发到 `@rpa/mcp` 的 workspace MCP control。

## Policy

`RunnerConfig.mcpPolicy` 决定可见工具：

```text
enabledToolGroups
enableTools
disableTools
```

`resolveEnabledToolNames` 产生最终集合，server 的 `tools/list` 与 handler map 使用同一 policy。

## 与其他 surface 的关系

- Action：Extension/Product/browser lifecycle message protocol；
- MCP：外部 tool discovery/call protocol；
- Control RPC：本地调试/eval 通道。

三者可以共享 executor 能力，但不是别名关系。

## 禁止事项

- 禁止恢复绕过 Workspace 的全局 MCP runtime；
- 禁止让 Control import MCP implementation；
- 禁止 tool handler 持有全局 WorkspaceRegistry；
- 禁止把 Control RPC method 塞入 `tools/list`。
