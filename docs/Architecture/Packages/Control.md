# `@rpa/control` 控制面

## 定位

`@rpa/control` 是多 Workspace 的**管理面 owner**。它持有 `WorkspaceRegistry`、全局 Action dispatch/projection 与本地 Control RPC；单 Workspace 的内部执行能力属于 `@rpa/workspace` / `@rpa/executor`。

直接依赖：

```text
platform
shared
workspace
   ^
   |
control
```

禁止依赖 executor；Control 若需要停止/检查 Workspace，只能调用 Workspace facade。

## Public facade

```text
@rpa/control/channel
@rpa/control/workspace
```

### `workspace`

`src/workspace/registry.ts` 持有：

```text
name -> Workspace
activeWorkspaceName
```

负责 create/get/list/remove/rename/setActive 与 registry change notification。

`src/workspace/control.ts` 处理全局 lifecycle：

```text
workspace.list/create/setActive/close
workflow.list/create/open/rename/saveAs/resetDefault
log.ext
```

### `actions`

Control 的 `src/actions/` 只实现**管理面 routing glue**：

- `dispatcher.ts`：消费 `@rpa/shared/action` 的 classify/envelope contract；
- `gateway.ts`：control route 与 single-workspace route；
- `projection.ts`：Workspace changed/sync/list projection。

Action 协议本身不在 Control，owner 是 `@rpa/shared/action`。

### `channel`

`src/control/` 是本地 Control RPC transport：Unix socket / Windows named pipe、JSON Lines client/server、shutdown。Wire contract 由 `@rpa/shared/control` 提供。

## 与 Workspace 的边界

```text
control
  -> WorkspaceRegistry
      -> Workspace
          -> executor
```

Control 可以选择某个 Workspace 并调用其公开能力，但不能直接 import executor internals。

## 关键不变量

1. Control 持有 Workspace 集合；Workspace 不反向知道 Control。
2. Registry 不 import browser/executor。
3. Action envelope/catalog 不在 Control 复制维护。
4. global lifecycle 不进入 WorkspaceRouter。
5. Control package 不直接拥有 MCP tool schema/server；这些是 executor 执行 surface。

## 相关文档

- `docs/Contract/ActionProtocol.md`
- `docs/Contract/ControlRPCProtocol.md`
- `docs/Contract/ControlEvalProtocol.md`
- `docs/Runtime/WorkspaceAndTab.md`
