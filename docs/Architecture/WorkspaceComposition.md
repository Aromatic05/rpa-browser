# Workspace Agent Composition

## 定位

`packages/agent/service/src/binding/factory.ts` 是 `@rpa/service` 的 per-Workspace Agent binding/composition point；最终由 `app/agent` 的 composition root 把它作为 `WorkspaceAgentFactory` 注入 `@rpa/workspace`，而多 Workspace registry 由 `@rpa/control` 持有。

它的职责是 wiring，不是实现业务逻辑。

## 组合图

```text
WorkspaceAgentFactoryDeps
  |- tabs
  |- runStepsDeps
  |- execution lease port
  |- port allocator
  `- runner config
        |
        v
createWorkspaceAgentFactory
  |- MCP/browser tool deps
  |- native ConversationStore
  |- ReAct baseline runner
  |- Workspace Library + Knowledge seam
  |- Program Executor / Saver / Library
  |- Program-first runner
  |- Execution router
  |- Workbench Entity service
  |- Saved Automation Run service
  |- Workbench Resource service
  |- SessionManager / Agent service
  |- Product controller
  |- Workbench facade
  `- AgentControl
```

## Browser tool adapter

Factory 先把 executor 的 workspace/tab/runSteps 能力缩成 `WorkspaceMcpToolDeps`，然后创建：

```text
read tools
planning-control tools
full ReAct tools
```

Agent 不直接获得完整 Workspace object，只接收 Workspace 明确暴露的窄能力。

## Conversation ownership

每个 workspace 创建自己的 `AgentConversationStore`。如果配置 `dataDir`，conversation state 使用 workspace-scoped persistence；否则仅当前进程。

Program-first 和 ReAct baseline 共享同一个 conversation infrastructure，但使用不同 execution route。

## Program services

Factory 创建：

```text
programExecutor
programSaver
programLibrary
```

它们都绑定当前 workspaceName，并通过 executor 的 Workflow/DSL runtime 操作真实 artifact 和浏览器。

CredentialResolver 只注入 Program executor 的最终执行边界。

## Knowledge / Library

`createWorkspaceLibrary` 读取真实 Workflow artifact。

Runner 依赖拆成两层：`RunStepsHostDeps` 只包含 execution、PageSession、config、plugin、dispatch 等进程级能力；Workspace aggregate 构造时再绑定当前 `ExecutorWorkspaceContext` 与 Entity Rules provider，生成该 Workspace 独占的 `RunStepsDeps`。

因此 Service/Harness/Executor 只能访问已绑定的当前 Workspace，不能按名字查询 Registry；跨 Workspace 选择只存在于 Control/app composition root。

## Agent runners

```text
baselineRunner = createReactAgentRunner(...)
programRunner  = createProgramFirstAgentRunner(...)
router         = createAgentExecutionRouter(default=program)
```

配置默认走 Program-first。Baseline 保留用于 eval/对照。

## Workbench services

Factory 在 Agent service 外围再组装：

- opaque EntityRef service；
- saved/frozen AutomationRun；
- Resource document service；
- Program document service；
- persistent Chat/facade；
- Build authoring。

这些服务复用相同的 Program executor/library/conversation/SessionManager，避免出现 UI 独立 runtime。

## Semantic BrowserAction bridge

Program effect 先通过 `projectBrowserEffectPresentation` 取得业务 verb/entity binding；如存在 semantic binding，再注册为 Workbench EntityRef。

因此 Run/Chat 看到的是同一语义来源：

```text
DSL effect
 -> Entity Rules semantics
 -> BrowserAction presentation
 -> EntityRef
```

而不是 Extension 再读 DOM 猜动作含义。

EntityRef 的物理 reveal 也不在 Service/Harness 内实现。Factory 接收 Workspace 注入的 `revealEntity` capability；backend Workbench 只保存 opaque handle 与 semantic key mapping。Workspace 决定 tab，Executor 决定 PageSession/entity root/canonical locator 与 highlight。

## Agent service

最后创建 `WorkspaceAgentService`：

- SessionManager；
- ProductController；
- Workbench facade；
- HTTP service；
- AgentControl Action adapter。

Workspace aggregate 持有这个 Agent service；`@rpa/service`/Harness 都不反向持有 Workspace aggregate 或全局 WorkspaceRegistry。

## SOLID 边界

Factory 可以知道很多接口，因为它是 composition root；但必须遵守：

- 只 new/compose，不写新的状态机；
- 依赖具体实现的位置尽量集中；
- 各 domain service 自己持有状态；
- 上游 consumer 依赖 public facade/type，不 deep import package internals。

## 关键不变量

1. workspace-specific dependencies 在 factory 中一次组装。
2. Program/ReAct 共用底层资源但不混执行语义。
3. Workbench 不另建浏览器/Agent runtime。
4. credential resolver 只在执行边界进入。
5. knowledge provider 不在 factory 时机伪造未注册 workspace。
6. factory 不承担 domain business logic。
7. factory 不把 Page/Locator 传进 Service/Harness；Entity reveal 只接收 Workspace capability。
