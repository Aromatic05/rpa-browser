# Action 协议

## 概述

Action 是 Extension 与 Agent/runtime 之间的消息 envelope。协议与 action catalog 的唯一 owner 是 `@rpa/shared/action`；Control 负责全局 route/Workspace lookup，单 Workspace 的 prefix forwarding 归 `@rpa/workspace`。

关键实现：

- `packages/core/shared/src/action/`：Action 类型、catalog、envelope/classify/result contract。
- `packages/agent/control/src/actions/`：全局 dispatcher、control/workspace gateway 与 projection。
- `packages/core/shared/src/action/server.ts`：Agent 侧 Action WebSocket server。
- `packages/core/shared/src/action/client.ts`：Extension 侧 Action WebSocket client。
- `app/agent/src/entrypoints/agent.ts`：应用装配。
- `app/extension/src/actions/`：Extension adapter 侧 envelope/classifier/gateway。

## Envelope

```ts
{
  v: 1,
  id: string,
  type: string,
  workspaceName?: string,
  payload?: unknown,
  at?: number,
  traceId?: string,
  replyTo?: string
}
```

### Address 规则

顶层禁止：

```text
scope
workspaceId
tabToken
tabName
tabId
windowId
chromeTabNo
```

payload 禁止作为 legacy runtime address 的字段：

```text
scope
workspaceId
tabToken
tabId
```

`payload.tabName` **允许**，由具体 workspace action schema 管理。

`action.workspaceName` 与 `payload.workspaceName` 不能同时出现。

## Message kind

`classifyActionType` 把 type 分为：

- `command`：显式注册于 `REQUEST_ACTION_TYPES`
- `reply`：合法 request type 的 `.result/.failed`
- `event`：固定 event 或合法 domain 的 `.started/.progress/.completed/.canceled/.event/.step.started/.step.finished`
- `invalid`

不存在未注册 command 的隐式执行。

## Command routing

Routing 不再仅靠“有没有 workspaceName”一个条件；先识别明确 control/workspace domain，再用 workspaceName 作为 fallback。

### Control command

当前 control-plane lifecycle 包括：

```text
workspace.list
workspace.create
workspace.setActive
workspace.close
workflow.list
workflow.create
workflow.open
workflow.saveAs
workflow.rename
workflow.resetDefault
log.ext
```

Control command 不使用顶层 `workspaceName` 作为 route address；需要指定目标 workspace/workflow 时使用该 action 的 payload field，例如：

```text
workspace.setActive {workspaceName}
workspace.close {workspaceName}
workflow.open {workflowName}
workflow.rename {fromName,toName}
workflow.saveAs {sourceName,targetName}
```

### Workspace command

以下 domain 进入 workspace route：

```text
tab.*
record.*
play.*
dsl.*
checkpoint.*
entity_rules.*
task.run.*
mcp.*
agent.*
```

这些 command 使用顶层 `action.workspaceName` 由 Control 选择 `Workspace`。

### Fallback

对未列入显式 control/workspace category、但仍属于合法 request catalog 的 command：

- 有顶层 `workspaceName` -> workspace route
- 无顶层 `workspaceName` -> control route

顶层与 payload 同时声明 workspaceName -> invalid。

## WorkspaceRouter

`packages/agent/workspace/src/aggregate/router.ts` 基于 `@rpa/shared/route` 的 longest-prefix snapshot，只做单 Workspace 内 prefix forwarding：

```text
tab.*                    -> TabsControl
record.* / play.*        -> RecordControl
checkpoint.record.*      -> RecordControl
dsl.*                    -> DslControl
checkpoint.*             -> CheckpointControl
entity_rules.*           -> EntityRulesRuntime
task.run.*               -> RunnerControl
mcp.*                    -> McpControl
agent.*                  -> Agent control adapter
```

Router 不解析 control-plane lifecycle，不承担 Workspace lookup 或 workflow filesystem mutation，也不接受 WorkspaceRegistry 参数。

## Tab identity

- Action 顶层没有 `tabName`。
- workspace browser operation 需要指定 tab 时，在 action/tool payload 使用 `tabName`。
- Runtime tab identity 归 `@rpa/workspace` 的 `WorkspaceTabs`。
- Chrome tab/window/bindingName 映射只存在于 Extension adapter 与 browser-session binding 层，不进入通用 Action address schema。

已删除 `tab.init`。

## Reply 与 event

成功 reply：

```text
<request-type>.result
```

失败 reply：

```text
<request-type>.failed
```

`replyTo` 指向原 request id。

Event 不应伪造成 reply；WS client 只用 reply action resolve pending request。

## Agent / Product

Agent 相关 request 仍是 workspace-scoped Action：

```text
agent.start / stop / status / run
agent.sessions.*
agent.product
```

`agent.product` 是 Product Workbench transport surface；UI projection/sanitization contract 不等于 Agent internal session object。

## 已删除/禁止恢复

```text
tab.init
workspace.save
workspace.restore
workflow.status
workflow.init
workflow.record.save
```

禁止为了旧调用方重新注册这些 request type 或增加 fallback route。

## 一致性验证

Agent/Extension 不再各自维护 Action protocol 副本；共同 envelope/catalog/classifier 直接消费 `@rpa/shared/action`，adapter 行为由 integration tests 验证：

- `app/agent/tests/integration/actions/classify_discipline.test.ts`
- `app/agent/tests/integration/actions/agent_sessions_action_routing.test.ts`
- `app/extension/src/__tests__/action_resolution.test.mjs`
- `app/extension/src/__tests__/action_flow.test.mjs`
