# `@rpa/recording` Recording 与 Replay 包

## 定位

`@rpa/recording` 是 workspace-scoped 用户录制、语义归一、enrichment、Replay 与 checkpoint recording 的 owner。它把真实 Browser interaction 转换为 canonical Step Recording，并在 Replay 时复用 `@rpa/executor` 的统一执行能力；它**不拥有 Step executor、PageSession、Workspace aggregate 或 Workflow filesystem**。

直接依赖：

```text
executor   runner   script   shared   snapshot   workflow
    \        |        |         |         /
                       recording
```

`@rpa/recording` 位于 Runner/Executor 之上：Recording 通过 Runner 执行/刷新 PageSession，并消费 Executor Execution/Rules/Language substrate，但 Executor 不反向依赖 Recording。

## Public facade

```text
@rpa/recording/runtime
@rpa/recording/capture
@rpa/recording/checkpoint
```

### `runtime`

Workspace 运行时组合面：

- `createRecordControl` / `RecordControl`；
- `RecordingState` / `createRecordingState`；
- recording manifest/bundle/state lifecycle；
- `replayRecording` / `ReplayOptions`；
- tab recording lifecycle；
- recorder attach/cleanup helpers。

### `capture`

页面采集与 semantic ingest 面：

- `RecorderEvent`；
- recorder runtime enable/disable；
- snapshot port；
- target binding；
- select/choice normalization；
- step enrichment；
- recorder sink；
- `LocatorCandidate` / `ScopeHint` 等 Recorder-owned capture contract。

### `checkpoint`

人工 Procedure/Recovery 录制面：

- `buildRecordedCheckpoint`；
- `checkpointEntityRuleOptions`；
- checkpoint recording session start/get/finish/clear。

## 一级子系统

```text
capture/      DOM recorder payload、binding、record.event ingress、capture lifecycle
pipeline/     raw event -> canonical Step、pending/order/manifest/snapshot
normalizer/   choice/select 等多事件语义归一
enhancement/  Step resolve/canonical snapshot enrichment
checkpoint/   Procedure/Recovery recording、DSL compiler、save projection
replay/       saved/unsaved Recording -> live Runner execution
public/       runtime/capture/checkpoint facade
```

Recording 全源码图必须无环。`control.ts` 不重新吸收子状态机：

```text
control.ts
├── capture/control.ts      record.event
├── checkpoint/control.ts   checkpoint.record.*
├── replay/control.ts       play.start / play.stop
└── ordinary record.*       start/stop/get/save/load/clear/list
```

## Executor dependency boundary

Recording 对 Executor 的依赖只能经过已有 facade：

```text
@rpa/executor/context
@rpa/executor/execution
@rpa/executor/language
@rpa/executor/rules
@rpa/runner/runtime
@rpa/runner/session
@rpa/executor/session
```

禁止重新 deep-import `packages/agent/executor/src/*`。特别是：

- Replay 通过 `runStepList`，不实现第二套 Step executor；
- capture snapshot 通过 Session facade 获取 PageSession；
- checkpoint DSL compiler 通过 Language/Rules facade；
- workspace ownership 通过 Execution facade。

## Workflow boundary

Recording artifact 通过：

```text
@rpa/workflow/artifact
@rpa/workflow/storage
```

保存为 `recordings/<name>/`；Recording package 不直接拥有 Workflow filesystem layout/lock protocol。

## Build ownership

页面注入 payload 的源码与 bundle 都属于 Recording package：

```text
src/capture/payload/
src/capture/payload.bundle.js
src/capture/payload.bundle.js.map
```

`pnpm --filter @rpa/recording build:payload` 负责 bundle；Agent build 只委托该脚本并复制生成物，不硬编码 Executor 源目录。

## Workspace composition

当前 `WorkspaceExecutor` 组合对象为了兼容仍有 `record: RecordControl` 字段，但这只是 Workspace 的 control composition bucket，不表示 Recording package 归 Executor 所有。实现 owner 是 `@rpa/recording`，`@rpa/workspace` 同时直接依赖 `recording` 与 `executor`。

## 关键不变量

1. Executor 不依赖 Recording。
2. Recording 不 deep-import Executor implementation。
3. Replay 不绕过 Runner/WorkspaceTabs 执行 browser effect。
4. `record.stop` 必须等待 event ingestion、pending semantic state 与 enrichment 静止后释放 ownership。
5. Capture 不把 selector/locator candidate 当最终 canonical identity。
6. Recording artifact 持久化只通过 Workflow facade。
7. public surface 只有 `runtime` / `capture` / `checkpoint` 三条显式 facade。

## 相关文档

- `docs/Runtime/Recording.md`
- `docs/Runtime/Replay.md`
- `docs/Runtime/TargetResolve.md`
- `docs/Contract/ArtifactContract.md`
- `docs/Architecture/Packages/Executor.md`
- `docs/Architecture/Packages/Workspace.md`
