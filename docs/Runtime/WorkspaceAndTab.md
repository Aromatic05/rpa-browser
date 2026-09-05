# Workspace 与 Tab

## 定位

Workspace 是运行时 aggregate；Workflow 是同名的持久化 artifact 容器：

```text
workspace.name === workflow.name
```

Workspace 负责 browser session、runtime tabs、execution ownership 和各 domain controls。Workflow lifecycle 本身不等于 browser lifecycle。

## RuntimeWorkspace

当前 aggregate 定义于 `packages/executor/src/runtime/workspace/workspace.ts`：

```text
RuntimeWorkspace
├── workflow
├── browserSession
├── tabs
├── record
├── dsl
├── checkpoint
├── entityRules
├── runner
├── mcp
├── agent
├── router
├── state
└── executionLease
```

`workflow.open/create/saveAs` 可以创建 RuntimeWorkspace shell，但不会因为“打开 workflow”自动启动浏览器。

## BrowserSession ownership

Workspace 级 browser lifecycle 位于 `packages/executor/src/runtime/browser/browser_session.ts`，底层 browser primitive 位于 `@rpa/browser`。

`WorkspaceBrowserSession` 拥有：

- workspace-specific user-data directory；
- BrowserContext lifecycle；
- `PageRegistry` binding primitive；
- Extension session WebSocket port；
- CDP port（CDP mode）；
- Extension runtime configure/readiness；
- start/stop。

Runtime browser session 不属于 `@rpa/harness`，也不由 Extension UI 自己创建。

## WorkspaceTabs

`packages/executor/src/runtime/workspace/tabs.ts` 是 workspace 内 tab identity 的唯一 owner。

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

主要操作：

- `createTab`
- `awaitTabPage`
- `createTabPage`
- `bindPage`
- `closeTab`
- `setActiveTab`
- `getActiveTab`
- `resolveTab`
- `reportTab / pingTab`
- `reassignTab`
- `reset`

PageRegistry 只提供低层 page binding/等待能力；tab 的业务 identity、active 状态和 lifecycle 归 `WorkspaceTabs`。

## Extension binding

Extension browser adapter 位于 `app/extension/src/background/`。

Extension 维护 Chrome tab/window 与 runtime bindingName 的本地映射，并把 browser lifecycle 转成 workspace-scoped Action。重要约束：

- Extension 不创建第二套 Workspace/Tab runtime。
- 已有 bindingName 必须映射到唯一 workspace/tab identity。
- 未绑定的 Chrome tab 不通过“猜 active workspace + 随机 fallback”伪造成已绑定 tab。
- `tabName` 不出现在 Action 顶层；具体 `tab.*` payload 可以携带 `tabName`。
- `tab.opened/report/ping/activated/closed/reassign` 最终都由 workspace runtime 消费。

Extension 生命周期细节由 `app/extension/src/background/life.ts` 与 `state.ts` 维护；Action envelope 见 `docs/Contract/ActionProtocol.md`。

## Action scope

Action routing 不是“所有无 workspaceName 都自动属于当前 workspace”。

- workspace command：`tab.* / record.* / play.* / dsl.* / checkpoint.* / entity_rules.* / task.run.* / mcp.* / agent.*`
- control command：workspace/workflow lifecycle 等 control-plane operation
- workspace command 使用顶层 `action.workspaceName`
- control command 需要目标 workspace 时使用该 action 自己的 payload field
- 顶层和 payload 同时声明 workspaceName 为 invalid

详细规则见 `docs/Architecture/RuntimeArchitecture.md`。

## Tab lifecycle 与 Recording

`TabsControl` 将 tab lifecycle 统一映射到 runtime tab：

- `tab.list` 只读返回当前 workspace tabs；
- `tab.setActive` 切换 runtime active tab；
- create/opened/report/ping/reassign/closed 更新同一个 WorkspaceTabs；
- workspace 处于 recording state 时，create/activate/close 会进入 tab lifecycle recording。

录制测试不能绕过 TabsControl 直接修改 registry 来证明多 tab recording 正确。

## Browser 启动时机

Workflow selection 与 BrowserSession start 分离：

- `workflow.open`：选择/创建 runtime workspace shell，不导航、不创建业务 tab。
- 真正需要浏览器的 operation（例如执行 Automation、显式 browser operation）才启动/使用 BrowserSession。
- 关闭/rename/reset 等 destructive lifecycle 在 active execution 时会被 workspace execution ownership 阻止。

## New Tab / Product surface

主 Extension newtab 是同一 BrowserSession/Extension runtime 的控制面，不是第二个 app/runtime。它读取已配置的 Extension session，并通过同一 Action/WebSocket contract 访问 Product Library 与 Automation run。

参见 `docs/Architecture/ExtensionStartPage.md`。

## 失败边界

- tabName 不存在：返回 not-found/bad-args，不选择任意 tab。
- Page binding stale/closed：RuntimeTab 标记 stale，后续显式重新绑定。
- active tab 缺失且调用方没有显式 tabName：需要 active tab 的 operation 明确失败。
- BrowserSession stop 后 runtime-only tabs 被 reset，不能继续持有旧 Page。
- workspace 有 active execution lease 时 destructive lifecycle 不得拆掉 browser/runtime。
