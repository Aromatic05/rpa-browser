# `@rpa/control` 控制与协议基础设施

## 定位

`@rpa/control` 收纳跨模块共享的控制协议与 transport：

- Action envelope/type catalog；
- Action reply/error contract；
- 本地 Control RPC；
- MCP HTTP transport、schema 和 tool registry contract。

它不实现业务 action。真正的 workflow/tab/record/dsl/agent 行为在 `@rpa/executor` / `@rpa/harness`。

依赖：

```text
@rpa/platform
      ^
      |
@rpa/control
      ^
      +---- @rpa/executor
      +---- @rpa/harness
```

## Public facade

```text
@rpa/control/actions
@rpa/control/channel
@rpa/control/mcp
```

### `actions`

内部目录 `src/actions/`：

- `action_types.ts`：所有合法 request/fixed event 类型；
- `envelope.ts`：Action envelope 结构；
- `classify.ts`：command/reply/event 分类；
- `results.ts`：统一成功/失败 reply；
- `action_protocol.ts`：协议辅助。

Action 是 Extension/Agent runtime 之间的控制 envelope，不是 Step。

### `channel`

内部目录 `src/control/`：

- local endpoint 解析；
- Unix socket / Windows named pipe transport；
- JSON Lines request/reply；
- client/server；
- shutdown 注册。

Control RPC 是本机开发/诊断通道。具体 eval 由 executor 的 `runControlEval` 实现，因此 transport package 不需要认识 runtime 对象。

### `mcp`

内部目录 `src/mcp/`：

- `contracts.ts`：handler/tool contract；
- `schemas.ts`：MCP input schema；
- `tool_registry.ts`：工具描述注册；
- `server_runtime.ts`：HTTP POST MCP transport。

MCP transport 只把 `tools/list` / `tools/call` 交给注入的 handler；browser/workspace tool handler 位于 executor。

## Action 与 Step 的边界

```text
Extension / external client
        |
      Action
        |
control/executor dispatcher
        |
   domain handler
        |
       Step
        |
   browser runtime
```

因此：

- Action 表达“对 runtime 发什么控制请求”；
- Step 表达“executor 要执行什么自动化指令”；
- MCP 是外部 tool transport；
- 三者不能互相替代。

## 关键不变量

1. 协议层不得 import executor/harness。
2. 未知 Action type 必须显式 unsupported，不能 fallback。
3. request/reply/event 分类必须由 catalog 驱动。
4. transport 不持有 workspace/domain 状态。
5. MCP handler 注入而不是在 control package 内直接调用 browser。

## 相关文档

- `Contract/ActionProtocol.md`
- `Contract/MCPProtocol.md`
- `Contract/ControlRPCProtocol.md`
- `Contract/ControlEvalProtocol.md`
