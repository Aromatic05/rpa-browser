# 回放机制

## 概述

Replay 执行 Recording 保存的 canonical Step 序列，并重建 **recorded tabName -> runtime tabName** 映射。所有单步仍通过 `runStepList`，不维护另一套 browser executor。

实现：`packages/agent/authoring/src/recording/replay/runtime.ts`。

## 输入

核心输入包括：

```text
workspaceName
initialTabName
steps
stepResolves?
enrichments?
recordingManifest?
stopOnError
Workspace
ExecutionBindings
PageRegistry
```

`stepResolves` 与 recording enrichment 在执行前注入对应 Step；最终 target resolution 仍走 Snapshot V2 canonical locator。

## Tab binding

Replay 维护：

```text
recordedTabName
  -> runtimeTabName
  -> status: reused | created
  -> closed?
```

若 Recording manifest 包含 initial tabs：

1. 使用 manifest 的 `tabRef` 作为目标 runtime tabName。
2. runtime 已有该 tab 时复用。
3. 缺失时通过 `ExecutionBindings.createExecutableTab` 建立真实 executable tab。
4. 初始化后仍找不到 tab -> `ERR_REPLAY_TAB_INIT_FAILED`。

这不是旧 token mapping；Replay 不依赖 tokenToTab fallback。

## Tab side effects

页面动作可能被动打开/关闭 tab。Replay 在每个 Step 前后比较 WorkspaceTabs，并维护 pending tab-effect register：

- 非 `browser.create_tab` step 新增 tab -> pending created effect
- 非 `browser.close_tab` step 消失 tab -> pending closed effect
- 重复/冲突 effect 显式标为 conflict

后续录制的 lifecycle Step 消费这些 effect，保证“页面自己开 popup”和“显式 create_tab”不会重复创建两次。

## Step 执行

每个 Step：

```text
resolve recording tab identity
-> remap args.tabName 到 runtime tabName
-> 注入 resolve/enrichment
-> runStepList(... stopOnError=true)
-> 更新 tab effect / binding
-> emit replay event
```

Replay 自己不直接执行 Playwright click/fill。

## Event

内部 Replay event：

```text
step.started
step.finished
progress
```

RecordControl 再映射为产品 Action event：

```text
play.step.started
play.step.finished
play.progress
play.completed
play.failed
play.canceled
```

## Cancel / Stop

`play.stop` 设置 cancel 状态，但 workspace execution ownership 不能在正在执行的 Step 收尾前提前释放。Replay 在 Step 边界检查 `isCanceled`，终态返回 canceled。

## Failure

典型 Replay-specific error：

```text
ERR_REPLAY_TAB_NOT_BOUND
ERR_REPLAY_TAB_EFFECT_CONFLICT
ERR_REPLAY_TAB_EFFECT_MISMATCH
ERR_REPLAY_TAB_INIT_FAILED
ERR_REPLAY_TAB_CREATE_RESULT_INVALID
```

普通 Step failure 保留 Step error；`stopOnError` 决定是否在首个失败后终止序列。

## 约束

- 不用 active Chrome tab 猜 recorded tab identity。
- 不允许缺失 tab binding 时把 Step 发到任意当前页。
- 不绕过 WorkspaceTabs 创建/关闭 tab。
- Replay 与 DSL/task/recording 共用 workspace execution ownership，不能同时修改同一 workspace。
