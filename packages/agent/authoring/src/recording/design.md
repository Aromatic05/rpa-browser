# Recording 模块架构

`packages/agent/authoring/src/recording/` 负责把真人在真实页面上的交互转换为可持久化、可回放的 Step Recording，并在回放时重新绑定 runtime tab 与 canonical target。

完整运行时说明见：

- `docs/Runtime/Recording.md`
- `docs/Runtime/Replay.md`
- `docs/Runtime/Runner.md`
- `docs/Runtime/Snapshot.md`

本文只描述源码目录内部 ownership 和依赖纪律。

## 1. 模块分层

```text
capture
  -> pipeline
      -> normalizer
      -> enhancement
  -> recording facade/state
  -> control
  -> replay
```

目录：

```text
recording/
├── capture/       页面 Recorder payload 与 Playwright binding
├── pipeline/      raw event -> Step 的主流水线与 manifest/pending/order
├── normalizer/    结构化交互归一，例如 select_option
├── enhancement/   Step resolve/snapshot sidecar 增强
├── control.ts     ordinary record.* Action control/composition
├── recording.ts   workspace recording state 与稳定 runtime substrate
├── replay/        play.start/stop control + live replay runtime
├── checkpoint/    checkpoint.record.* control/compiler/build helpers
├── checkpoint_recording.ts
├── sink.ts
└── types.ts
```

## 2. Capture：只采集事实

`capture/payload/` 运行在页面上下文，监听真实 DOM 事件；`capture/recorder.ts` 负责注入 payload、建立 binding 并接收 RecorderEvent。

Capture 可以记录：

```text
event type
selector/locator candidates
value/checked/key
attrs/state/a11y hints
pointer/scroll facts
```

Capture **不负责**：

- 生成最终 Step；
- 判断业务 Entity；
- 自己识别一套 custom select/date picker 业务模型；
- 写 Workflow artifact；
- 执行 replay。

复杂控件语义优先由 Snapshot V2 canonical ControlIndex 提供，不能在页面 payload 再维护一套平行 DOM 识别器。

## 3. Pipeline：录制主数据流

### `pipeline/input.ts`

处理 `record.event` 输入边界：

- raw RecorderEvent；
- 已构造 StepUnion；
- first-tab/navigation 输入；
- 转交 Step pipeline。

### `pipeline/state.ts`

维护 workspace recording runtime state，包括：

```text
recording enabled/workspace ownership
recordings / unsaved recording
recording enhancements
manifest
pending fills
pending enhancements
navigation/click/scroll dedupe state
replay flags/cancel state
```

这些是进程内录制状态，不是 Workflow artifact source of truth。

### `pipeline/pending.ts`

对不能立即确定最终语义的事件做短期聚合，例如：

- fill/input/change/paste；
- checkbox group selection；
- custom-select trigger/option sequence。

Pending 必须在明确边界 flush：

```text
next conflicting action
navigation
tab lifecycle
record.stop
record.save
record.clear/teardown
```

不能因 UI 关闭或 stop 丢掉已进入 pipeline 的用户操作。

### `pipeline/step.ts`

主流程：

```text
RecorderEvent
 -> sanitize/dedupe/pending
 -> normalizeRecorderEvent
 -> pass | handled | pending
 -> fallback raw event mapping when pass
 -> append Step
 -> enqueue enhancement
```

Fallback 基本映射仍覆盖：

```text
navigate -> browser.goto
click    -> browser.click
input    -> browser.fill
change   -> browser.fill
date     -> browser.fill
select   -> browser.select_option
keydown  -> browser.press_key
paste    -> browser.fill
scroll   -> browser.scroll
```

选择类事件若被 normalizer 接管，则不会再走 fallback 产生重复 Step。

### `pipeline/order.ts`

保存/输出前稳定 Step 顺序，特别是：

- tab lifecycle；
- navigation；
- 用户动作；
- 迟到 pending flush。

它只整理已存在 Step 的时序，不重解释业务语义。

## 4. RecordTargetBinding：共享 canonical target 原语

Normalizer 与 enhancement 共享 `RecordTargetBinding`，把 RecorderEvent 对齐到 Snapshot V2：

```text
RecorderEvent selector/evidence
 -> PageSession canonical observation
 -> unique targetNodeId
 -> owning control/component
 -> RecordTargetBinding
```

绑定信息可以包含：

```text
snapshot identity
targetNodeId
controlRef
component kind/root
```

这些字段用于录制内部推断；最终 Step args 不应泄漏 Snapshot 内部 controlRef/component object。

绑定必须保持 exact/unique。歧义不能“取第一个”。

## 5. Normalizer：把低级事件归一成稳定 Step

`normalizer/` 当前主要负责 `browser.select_option`。

支持的 canonical control kind：

```text
native_select
radio_group
checkbox_group
custom_select
```

前提：control 的 owner/capability 明确支持 `browser.select_option`。

### Native select

`select` 事件直接转为 `browser.select_option`。

### Radio group

只把 `checked=true` 的 radio change 录成选择动作；unchecked companion event 被吸收。

### Checkbox group

单个 checkbox change 进入 pending，flush 时读取 Snapshot 最终 selected set，产出**一条** group-level `browser.select_option`。

### Custom select

```text
trigger click
 -> pending select session
 -> option click in same control
 -> browser.select_option
```

若后续动作证明 trigger 不是完成一次 select，则 pending trigger 按普通 click 释放，而不是丢弃。

## 6. `browser.select_option` 的持久协议边界

Step args 保持最小执行语义：

```text
nodeId?
selector?
resolveId?
values
```

禁止为了录制方便把以下 Snapshot 内部信息写进 Step args：

```text
controlRef
component kind
searchText（当前无对应执行语义）
timeout（属于 waitPolicy）
```

更丰富的目标 evidence 写入 resolve/enhancement sidecar。

## 7. Enhancement：异步 sidecar，不改 Step 语义

`enhancement/queue.ts` 管理异步增强任务；`enhancement/build.ts` 读取 PageSession/Snapshot evidence，生成：

```text
resolveHint
resolvePolicy
target fingerprint
entity binding evidence
capture metadata
```

原则：

- enhancement 在 Step 已接受后运行；
- 不改变 `step.name`；
- 不改变业务 args；
- 不决定 raw event 是否 accepted；
- 失败不应让已经录下的用户动作凭空消失。

`record.stop/save` 在需要持久 sidecar 前会等待已进入队列的 enhancement 收尾。

## 8. Recording state / facade

`recording.ts` 对外提供 workspace 录制生命周期：

```text
createRecordingState
ensureRecorder
isWorkspaceRecordingEnabled
getRecordingBundle
getWorkspaceUnsavedRecordingBundle
cleanupRecording
checkpoint-recording helpers
```

外部 package 不应 deep-import pipeline 子目录；跨 package API 经 `@rpa/authoring/recording`、`@rpa/authoring/capture`、`@rpa/authoring/checkpoint` 三条 facade。

## 9. Control

Action control 已按状态机 owner 分开：

```text
control.ts              record.start/stop/get/save/load/clear/list
capture/control.ts      record.event
replay/control.ts       play.start/play.stop
checkpoint/control.ts   checkpoint.record.*
```

Control 负责：

- workspace execution ownership；
- recorder install/teardown；
- pending/enhancement drain；
- Workflow persistence；
- replay lifecycle；
- Action reply/event。

它不重新实现 raw event normalization 或 Step executor。

## 10. Structured Teach 与普通 Demonstration

两个 authoring flow 共用 recording infrastructure，但 artifact 语义不同：

### Demonstration

```text
record.*
 -> Step sequence + resolve sidecar
 -> recording artifact
 -> replay
```

### Procedure / Recovery Teach

```text
checkpoint.record.*
 -> captured business actions/mappings
 -> structured checkpoint body/metadata
```

不能把 Demonstration recorder 当 Procedure 保存，也不能把 checkpoint recorder 的结构语义降级成普通 replay steps。

## 11. Replay

`replay.ts` 不直接执行 DOM 操作，而是逐 Step 走统一 Runner。

Replay 维护 recorded tab -> runtime tab binding，并处理：

- initial tab reuse/create；
- tab create/close side effects；
- step resolve/enhancement 注入；
- progress/cancel；
- effect mismatch/conflict。

缺失/歧义 tab effect 必须明确失败，不把 Step 随便发到当前 active page。

详细状态机见 `docs/Runtime/Replay.md`。

## 12. Snapshot / Runner 边界

```text
Snapshot V2
  canonical page/control facts
        |
        v
Recording normalizer/enhancement
  recorded intent + evidence
        |
        v
Step artifact
        |
        v
Runner
  canonical target re-resolution + execution
```

Recording 不持有一份独立 Snapshot cache；它通过共享 PageSession/Snapshot port 使用当前 canonical facts。

## 13. 并发与 teardown

Workspace 同时只能有一个 mutation owner。Recording 从 start/preflight 到 recorder teardown、pending flush、已进入的 `record.event` 和 enhancement drain 完成前都保持 ownership。

因此：

- `record.stop` 不是“把 bool 改 false 就返回”；
- 迟到但已经进入 pipeline 的 event 必须稳定收尾；
- stop 后新的 event 不再重新绑定 Page；
- playback 与 recording/DSL/Agent mutation 互斥。

## 14. 当前明确边界

当前 Recording 不承诺把所有 UI widget 自动归一成高层 Step。未建立 canonical component/执行语义的控件，应保持可诊断的基础 Step 或明确 unsupported，而不是在 capture payload 增加站点特判。

新增 normalizer 时应满足：

1. 基于 Snapshot canonical facts；
2. 输出已有稳定 Step ABI；
3. 有真实 browser fixture/replay test；
4. 不把组件内部字段加入持久 Step args；
5. 不破坏 raw event fallback。
