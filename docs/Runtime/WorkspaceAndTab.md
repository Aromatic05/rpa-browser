# Workspace 与 Tab

## 定位

Workspace 是一个运行时 aggregate；Workflow 是同名持久化 artifact 容器：

```text
workspace.name === workflow.name
```

当前 ownership 分为三层：

```text
@rpa/control
  WorkspaceRegistry / global lifecycle
        |
        v
@rpa/workspace
  Workspace aggregate / tabs / router
        |
        v
@rpa/executor
  execution capabilities
```

## Workspace aggregate

定义于 `packages/agent/workspace/src/aggregate/runtime.ts`：

```text
Workspace
├── name
├── workflow
├── tabs
├── executor
│   ├── browser
│   ├── record
│   ├── dsl
│   ├── checkpoint
│   ├── entityRules
│   ├── runner
│   └── mcp
├── agent
├── router
├── state
├── executionOwner
└── executionLease
```

`workflow.open/create/saveAs` 可以创建 Workspace shell，但不会因为“打开 workflow”自动启动业务浏览器页面。

## Control ownership

`packages/agent/control/src/workspace/registry.ts` 是多 Workspace 管理面：

- create/get/list/remove/rename；
- active Workspace；
- registry change notification。

Registry 只持有 `Workspace`，不直接 import executor/browser implementation。create/close/rename 等全局 lifecycle 位于 `packages/agent/control/src/workspace/control.ts`。

## Executor ownership

Workspace 显式持有 `executor: WorkspaceExecutor`。需要调用 executor handler 时，`packages/agent/workspace/src/aggregate/runtime.ts` 用 `toExecutorWorkspaceContext` 产生窄执行上下文。

因此：

- executor 不知道 WorkspaceRegistry；
- executor 不知道其他 Workspace；
- Workspace 是 executor 能力的上层聚合；
- Control 是 Workspace 集合的上层管理面。

## BrowserSession ownership

Workspace 内部 `browser` 是 `WorkspaceBrowserSession`，与 `executor` 并列。BrowserSession、BrowserContext、CDP、PageRegistry 与 reload 实现统一位于 `packages/agent/workspace/src/browser/`。

应用级创建位于 `app/agent/src/host/workspace_factory.ts`：先创建 workspace-specific BrowserSession，再传给 `createWorkspace` 聚合。

BrowserSession 拥有：

- workspace-specific user-data directory；
- BrowserContext lifecycle；
- PageRegistry binding；
- Extension session WebSocket port；
- CDP port（CDP mode）；
- Extension configure/readiness；
- start/stop。

BrowserSession 不知道 WorkspaceRegistry。

## WorkspaceTabs

`packages/agent/workspace/src/aggregate/tabs.ts` 是单 Workspace 内 tab identity 的 owner。

一个 `RuntimeTab` 包含：

```text
tabId
name (= tabName)
page | null
binding = unbound | bound | stale
url
title
createdAt / updatedAt
```

主要操作：create/await/createPage/bind/close/setActive/getActive/resolve/report/ping/reassign/reset。

`packages/agent/workspace/src/aggregate/tab_control.ts` 处理 `tab.*` Action，并在 recording 状态下把 create/activate/close lifecycle 映射到 recorder。

## WorkspaceRouter

`packages/agent/workspace/src/aggregate/router.ts` 只负责**一个 Workspace 内部**的 prefix forwarding：

```text
tab.*          -> TabsControl
record/play.*  -> authoring.recording
dsl.*          -> executor.dsl
checkpoint.*   -> executor.checkpoint
entity_rules.* -> executor.entityRules
task.run.*     -> executor.runner
mcp.*          -> executor.mcp
agent.*        -> agent control adapter
```

Router 不接受 Registry 参数，也不处理 workspace/workflow lifecycle。

## Extension binding

Extension browser adapter 位于 `app/extension/src/background/`。Chrome tab/window 与 runtime binding 的本地映射通过 workspace-scoped Action 汇报。

约束：

- Extension 不创建第二套 Workspace/Tab runtime；
- `tabName` 不出现在 Action 顶层；具体 `tab.*` payload 可以携带 tabName；
- 未绑定 Chrome tab 不能通过 active-workspace fallback 伪造已绑定 tab；
- BrowserSession stop 后 runtime-only tabs reset。

## Browser 启动时机

- `workflow.open`：只选择/创建 Workspace shell；
- `tab.open`、Automation execution 等需要浏览器的操作才启动 BrowserSession；
- close/rename/reset 等 destructive lifecycle 必须先通过 execution ownership 检查。

## 失败边界

- tabName 不存在：明确失败，不选择任意 tab；
- Page stale/closed：RuntimeTab 标记 stale；
- 无 active tab 且调用方未显式 tabName：需要 tab 的 operation 失败；
- active execution lease 存在：Control 不得拆掉 Workspace runtime。

## 相关文档

- `docs/Architecture/Packages/Workspace.md`
- `docs/Architecture/Packages/Control.md`
- `docs/Architecture/Packages/Executor.md`
- `docs/Contract/ActionProtocol.md`
