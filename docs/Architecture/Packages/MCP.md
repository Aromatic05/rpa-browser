# `@rpa/mcp` MCP Tool Surface

## 定位

`@rpa/mcp` 是 workspace-scoped MCP HTTP/JSON-RPC surface 的 owner。它拥有 tool schema、tool catalog、HTTP server、workspace tool binding 与 MCP service/control，但不拥有 BrowserSession、WorkspaceRegistry 或 Step executor。

直接依赖：

```text
executor   runner   script   shared
    \        |       /
          mcp
```

MCP 通过 `@rpa/runner/runtime` 复用统一 Step execution，通过 `@rpa/executor/context` / `runtime` 获取当前 Workspace 的窄 ports 与 service primitives。Executor 不反向依赖 MCP。

## Public facade

```text
@rpa/mcp/schema
@rpa/mcp/runtime
@rpa/mcp/server
```

### `schema`

负责 browser tool 输入 contract 与 Zod schema，包括 `toolInputJsonSchemas`。Schema 只描述 MCP tool 请求形状，不决定 Workspace 或 Page selection。

### `runtime`

负责：

- `McpToolHandler` / `McpToolResult`；
- tool catalog / policy resolution；
- Workspace MCP control/service；
- workspace tool handlers；
- tool registry。

### `server`

只暴露 `createMcpHttpServer`，持有 MCP SDK HTTP/JSON-RPC transport。

## Source structure

```text
src/
├── schema/
│   └── schemas.ts        browser tool input contracts / Zod schemas
├── tools/
│   ├── contracts.ts      handler/result contracts
│   ├── catalog.ts        tool specs / visibility policy
│   ├── handlers/         workspace tool implementation by capability
│   │   ├── contracts.ts  workspace handler deps
│   │   ├── invoke.ts     schema parse / workspace scope / single-Step execution
│   │   ├── navigation.ts / tabs.ts / actions.ts / observe.ts / batch.ts
│   │   └── factory.ts    tool-name registry + workspace execution wrapping
│   └── registry.ts       enabled handler registry
├── server/
│   └── http.ts           MCP SDK HTTP/JSON-RPC transport
├── runtime/
│   ├── workspace.ts      workspace MCP runtime composition
│   ├── service.ts        WorkspaceService adapter
│   └── control.ts        Action control adapter
└── public/
    ├── schema.ts
    ├── runtime.ts
    └── server.ts
```

内部依赖固定为：

```text
schema
  ↑
tools
  ↑
server
  ↑
runtime
```

准确说 `runtime -> server + tools`、`server -> tools`、`tools -> schema`；整个源码图必须无环。内部不再使用 `core/index.ts` barrel 回流。

## Workspace composition

当前 `WorkspaceExecutor` 为兼容仍保留 `mcp: McpControl` 字段，因此对象路径仍可能写成 `workspace.executor.mcp`。这只是 Workspace 的 control composition bucket，不表示 MCP implementation 属于 Executor package；实现 owner 是 `@rpa/mcp`，`@rpa/workspace` 直接依赖 `mcp` 与 `executor`。

## Execution boundary

```text
MCP client
  -> @rpa/mcp/server
  -> schema/catalog
  -> workspace tool handler
  -> @rpa/runner/runtime
  -> Step / browser runtime
```

MCP 不实现第二套 browser executor，也不通过全局 WorkspaceRegistry 寻找页面。

Agent runtime 复用这些 browser tool handler 时，依赖方向仍不变：`@rpa/service/binding` 作为 composition point 同时消费 MCP catalog/handlers 与 Harness 的 protocol-neutral Agent tool adapter，再把二者接起来。`@rpa/harness` 不直接依赖 `@rpa/mcp`，因此 HTTP/JSON-RPC surface 不会成为 Agent runtime substrate 的下层依赖。

## Tool policy

`RunnerConfig.mcpPolicy` 控制 tool visibility：

```text
enabledToolGroups
enableTools
disableTools
```

`resolveEnabledToolNames` 是 tool catalog、server `tools/list` 与 handler registry 的共同 policy authority。

## 关键不变量

1. Executor 不依赖 MCP。
2. MCP 通过 Runner public facade 执行 Step，并通过 Executor public facade 消费 Runtime/Context substrate。
3. tool handler 不持有 WorkspaceRegistry。
4. tool catalog 必须显式注册，不因 StepName 存在而自动暴露。
5. MCP / Action / Control RPC 是不同 protocol surface。
6. public surface 只有 `schema/runtime/server` 三条显式 facade。

## 相关文档

- `docs/Contract/MCPProtocol.md`
- `docs/Architecture/MCPIntegration.md`
- `docs/Architecture/Packages/Executor.md`
- `docs/Architecture/Packages/Workspace.md`
