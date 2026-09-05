# Workflow 生命周期

## 概述

Workflow lifecycle 负责持久 artifact identity 与同名 RuntimeWorkspace shell 的创建/选择/复制/重命名/重置。它与 BrowserSession lifecycle 明确分离：**打开 workflow 不等于打开网页**。

## Control-plane actions

当前 lifecycle command：

```text
workflow.list
workflow.create
workflow.open
workflow.saveAs
workflow.rename
workflow.resetDefault
```

这些 action 由 control plane 处理，不进入 WorkspaceRouter。

## Identity

核心不变量：

```text
workspace.name === workflow.name
```

`workflow.open` 返回的 `workspaceName` 是后续 `dsl.* / record.* / play.* / checkpoint.* / entity_rules.* / task.run.* / mcp.* / agent.*` workspace action 的显式 address。

不能依赖“当前 active workspace”猜测 mutation target。

## create

`workflow.create`：

1. 创建 canonical workflow filesystem root/manifest。
2. 创建同名 RuntimeWorkspace shell。
3. 将其设为 active workspace。
4. 不因为 create 自动启动 BrowserSession 或创建业务 tab。

默认 manifest entry DSL 为 `main`。

## open

`workflow.open`：

1. 从 filesystem 加载/验证 workflow。
2. 若同名 RuntimeWorkspace 不存在则创建；存在则复用/选择。
3. 设为 active workspace。
4. 返回当前 runtime projection，包括既有 browser session 是否已经运行。

明确禁止的副作用：

```text
BrowserSession.start
create about:blank
create business tab
navigate
run entry DSL
```

若已有 unbound placeholder/tab runtime state，open 保持真实状态，不为了“看起来已打开”生成第二个浏览器页面。

## DSL lifecycle

典型显式流程：

```text
workflow.open
-> dsl.get / dsl.save
-> dsl.validate (or dsl.test compatibility surface where applicable)
-> dsl.run
```

`dsl.run` 才进入 workspace execution ownership，并在第一个 effect 前冻结/校验 runtime dependency closure。

## saveAs

`workflow.saveAs` 创建新的 workflow identity：

- 复制 canonical artifact，而不是共享内存对象。
- DSL/Checkpoint/Entity Rules/Recording 等内容在目标 workflow 中成为独立持久 artifact。
- 后续修改 source/target 不互相污染。
- target 已存在或 source invalid 时必须在 mutation 前失败。

## rename

`workflow.rename` 同时迁移：

- filesystem workflow identity；
- artifact provider/runtime ownership；
- RuntimeWorkspace identity。

Preflight failure 不能先停止/破坏 source runtime。成功后旧 identity 不再可见。

## resetDefault

`workflow.resetDefault` 用于明确丢弃默认 workflow 的持久 artifact 并建立新的空默认 runtime。

它是 destructive lifecycle：若 workspace 当前被 task/run/record 等 execution owner 占用，必须拒绝替换，而不是强行 teardown 活动执行。

## workspace.close

`workspace.close` 关闭 runtime workspace/service/browser resources，但不删除 Workflow artifact。之后再次 `workflow.open` 会从持久化内容重建 RuntimeWorkspace。

## Browser lifecycle

BrowserSession 只有真正需要 browser execution 的路径才启动/使用，例如 Automation run、显式 browser operation 等。

因此：

```text
Workflow loaded != Browser started
Workspace exists  != Page exists
```

详见 `Runtime/WorkspaceAndTab.md`。

## 回归约束

以下行为有 integration tests 锁定：

- open 不创建 tab；
- open 无 browser/navigation side effect；
- workspace.close 后 open 从持久 artifact 重建；
- saveAs 后 source/target mutation 隔离；
- rename 正确迁移 runtime/artifact owner；
- rename preflight failure 不停止 source runtime；
- resetDefault 被 active execution ownership 阻止；
- open 不把 placeholder 变成额外 browser page。

对应：`app/agent/tests/integration/workflow/workflow_actions.test.ts`。
