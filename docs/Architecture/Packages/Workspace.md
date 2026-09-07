# `@rpa/workspace` 单 Workspace 聚合

内部依赖按 aggregate contract -> executor context adapter -> tab/router controls -> runtime composition 单向组织：`contracts.ts` 定义 `Workspace`/`WorkspaceExecutor`，`context.ts` 负责 `toExecutorWorkspaceContext`，`runtime.ts` 只做 composition。Workspace 仍是一个 package，不把每个内部 capability 拆成独立 package。

## 定位

`@rpa/workspace` 是**一个 Workspace 的 runtime aggregate owner**。它位于 executor 之上，把多个执行能力组合成一个 Workspace，但不知道全局 WorkspaceRegistry 或其他 Workspace。

直接依赖：

```text
shared   authoring   executor   runner   mcp   workflow
   \       |          |         |      /
                 workspace
```

关键 ownership：

```text
Workspace
├── workflow
├── tabs
├── browser
│   ├── BrowserSession
│   ├── BrowserContext / CDP
│   ├── PageRegistry
│   └── Extension reload
├── executor
│   ├── dsl
│   ├── checkpoint
│   ├── entityRules  # runtime provider/matcher/execute
│   ├── runner
│   └── mcp
├── authoring
│   ├── recording   # record/play/checkpoint-record
│   └── entity      # list/get/save/delete + annotator routing
├── entity reveal
├── agent
├── router
├── state
└── execution lease
```

Workspace 明确区分 execution 与 human authoring：`Workspace.executor` 只组合运行时执行语义，`Workspace.authoring` 组合人工 Recording/Entity control。两者都不拥有全局 WorkspaceRegistry。

## Source structure

```text
src/
├── browser/      BrowserSession / CDP / PageRegistry / profile / reload
├── aggregate/    Workspace object / tabs / router / context / Agent binding / entity reveal
└── public/       browser / runtime / tabs facades
```

内部依赖只有 `aggregate -> browser`；Browser runtime 不反向认识 Workspace aggregate。小型 tabs/router/context 不再各自制造目录。

## Public facade

```text
@rpa/workspace/runtime
@rpa/workspace/browser
@rpa/workspace/tabs
```

### `runtime`

`src/aggregate/runtime.ts` 创建 `Workspace` aggregate，并提供：

- `createWorkspace`
- `toExecutorWorkspaceContext`
- `assertWorkspaceReplaceable`
- `requireWorkspaceState`
- `stopWorkspace`
- `workspaceSummary`
- `createWorkspaceEntityReveal`

`toExecutorWorkspaceContext` 是向下调用 executor 的窄映射；executor 永远不接收 WorkspaceRegistry。

Workflow persistence 不由 Workspace facade 转发；需要 lifecycle/storage 的 consumer 直接依赖 `@rpa/workflow/storage`。

### `browser`

`src/browser/` 拥有 workspace-specific 浏览器生命周期，包括 BrowserSession、BrowserContext/CDP、PageRegistry、profile 与 Extension reload。`Workspace.browser` 与 `Workspace.executor` 并列；executor 只消费 `ExecutorPageRegistryPort` / `WorkspaceBrowserPort` 这类自己定义的窄接口，不依赖 `@rpa/workspace`。

### `tabs` / Entity reveal

`src/aggregate/tabs.ts` 是 runtime tab identity/active state owner；`src/aggregate/tab_control.ts` 处理 workspace-scoped `tab.*` Action。

`src/aggregate/entity.ts` 是 Workspace-scoped Entity reveal adapter：Hover 只能作用于当前 active tab，绝不为 hover 切换后台 tab；Reveal 可以先激活显式目标 tab，再取得该 tab 的真实 Page。拿到 Page 后，它只调用 `@rpa/runner/session` 的 reveal primitive，不在 Workspace 复制 PageSession/locator 算法。

因此物理链条是：

```text
Harness opaque reveal handle
 -> Workspace tab selection / activation
 -> Runner PageSession behavior + Executor canonical session/locator substrate
 -> Page effect
```

Harness 不接收 Page/Locator，Executor 不决定 active tab。

### `router`

`src/aggregate/router.ts` 使用 `@rpa/shared/route` 的 PrefixRoute snapshot，只在**单 Workspace 内**按 prefix 转发：

```text
tab.*          -> TabsControl
record/play.*  -> Authoring Recording control
dsl.*          -> DslControl
checkpoint.*   -> CheckpointControl
entity_rules.* -> Authoring Entity control
task.run.*     -> RunnerControl
mcp.*          -> McpControl
agent.*        -> Agent control adapter
```

Router 不做 workspace lookup，不处理 create/remove/rename，不认识 Registry。

## 与 Control 的边界

Control 持有多个 Workspace：

```text
Control WorkspaceRegistry
├── Workspace A
├── Workspace B
└── Workspace C
```

因此这些操作属于 `@rpa/control`：

- create/remove/rename/list Workspace；
- active Workspace；
- workflow lifecycle；
- 全局 Action dispatch/projection。

Workspace 绝不能 import Control。

## 关键不变量

1. `workspace.name === workspace.workflow.name`。
2. `Workspace` 显式持有 `browser: WorkspaceBrowserSession` 与 `executor: WorkspaceExecutor`，二者并列。
3. Workspace 不知道 Registry。
4. executor 不知道完整 Workspace aggregate，只接收 `ExecutorWorkspaceContext`。
5. destructive control lifecycle 必须先通过 Workspace execution ownership 检查。
6. tab identity/activation 与 Entity reveal 的 Page 选择属于 Workspace；Harness 不能持有 Page，Executor 不能选择 Workspace tab。

## 相关文档

- `docs/Runtime/WorkspaceAndTab.md`
- `docs/Architecture/RuntimeArchitecture.md`
- `docs/Architecture/Packages/Control.md`
- `docs/Architecture/Packages/Executor.md`
