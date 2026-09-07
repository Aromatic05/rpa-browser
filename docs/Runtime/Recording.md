# 录制机制

## 概述

Recording 是 `@rpa/authoring` 的 `recording/` 子域，负责从真实 Workspace/Browser lifecycle 采集 canonical Step、tab timeline、resolve/enrichment，并通过 Workflow facade 持久化。

主要实现：`packages/agent/authoring/src/recording/`。

## Workspace ownership

Recording 是 workspace-scoped execution owner：

- `record.start` 在 browser/page preflight 前取得 ownership。
- recording 期间新绑定到该 workspace 的 Page 可加入 recorder。
- `record.stop` 等待 recorder teardown、已进入 normalization 的 event、pending choice/fill flush 与 enhancement 收尾后才释放 ownership。
- 关闭录制入口后迟到 event 不再重新建立 page binding。

因此不能只把 UI 状态设为 stopped 就认为 Recording 已完全结束。

## Action

```text
record.start
record.stop
record.get
record.save
record.load
record.clear
record.list
record.event
```

`record.start` 使用顶层 `action.workspaceName`，不要求 `payload.tabName`；它面向整个 workspace 下的已绑定页面集合。

## 数据模型

内存 Recording 主要包含：

- canonical `StepUnion[]`
- Recording manifest / tab timeline
- resolve/enrichment
- workspace/tab source metadata

Step runtime metadata 只用于运行/诊断，不直接写入 `steps.yaml`。


`packages/agent/authoring/src/recording/pipeline/contracts.ts` 是 Recording 进程内 contract owner，集中定义 `RecordingState`、manifest/saved snapshot、pending choice session 与 `RecordingSnapshotPort`。`state.ts`、`pending.ts`、`manifest.ts`、`snapshot.ts`、normalizer 都只依赖这个低层 contract，而不是为了类型互相 import implementation；因此 Recording pipeline 的源码依赖图保持 DAG。

## Tab lifecycle

WorkspaceTabs 是 tab identity authority。Recording 会记录：

- tab create/open
- active tab changes
- tab close
- 每个 Step 的来源 tabName / URL context

多 tab recording 必须通过真实 TabsControl/WorkspaceTabs lifecycle；不能在 recorder 内维护第二套 tab registry。

## Event normalization

`record.event` 可以来自 browser recorder/raw event，并进入 normalization pipeline：

```text
raw event
-> normalize semantic action
-> target binding
-> canonical Step
-> optional resolve/enrichment
-> ordered recording state
```

对于 fill/select/choice 等存在多事件合并的交互，stop 前必须 flush pending semantic state。

## Resolve / enrichment

Recording 可以为 Step 构建：

```text
ResolveHint
ResolvePolicy
locatorCandidates
semantic/entity evidence
```

这些信息最终保存为 resolve sidecar/enrichment，不能替代 Snapshot V2 的 live canonical locator validation。

详见 `Runtime/TargetResolve.md`。

## 持久化

Workflow recording artifact：

```text
recordings/<name>/
├── recording.yaml
├── steps.yaml
└── step_resolve.yaml
```

- `recording.yaml.recordingName` 必须等于 artifact name。
- `recording.yaml.workspaceName` 保留录制来源 identity。
- `steps.yaml` 只保存 canonical core Step fields。
- `step_resolve.yaml` 保存 runtime resolve sidecar。
- `RPA_RECORD_DEBUG_STEPS=1` 可额外写 `steps.debug.yaml`，但它不是正式 artifact contract。

完整格式见 `Contract/ArtifactContract.md`。

## Replay

Recording 本身不实现回放 browser operation；`play.start` 读取 Recording 后进入 `replayRecording`，再逐 Step 调用统一 runner。

详见 `Runtime/Replay.md`。

## 失败边界

- workspace 无可执行/绑定页面时，start 返回明确失败。
- target 无法 canonicalize 时不得用任意 selector 兜底。
- save failure 不得伪造已保存 resource；authoring reservation 必须真实释放/保留。
- stop 不能在 in-flight recorder ingestion 还没完成时提前释放 workspace ownership。
