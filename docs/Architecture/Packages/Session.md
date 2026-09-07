# `@rpa/session` Agent Session 生命周期包

## 定位

`@rpa/session` 位于 `packages/agent/session/`，拥有 durable Agent Session 生命周期。它把一次 `@rpa/harness/execution` execution 组织成可暂停、恢复、取消、持久化并与 HITL interaction 关联的 Session；它不拥有 Agent loop、Debugger、Workbench document、HTTP transport 或 Workspace composition。

依赖方向固定为：

```text
service/workbench -> session -> harness
```

Harness 不反向依赖 Session，因此 Session lifecycle 可以独立 typecheck，也不会把上层 transport/composition 拉回 Agent runtime substrate。

## Public facade

```text
@rpa/session/runtime
@rpa/session/storage
```

`runtime` 暴露 SessionManager、lifecycle/activity/interaction/continuation/state contracts；`storage` 暴露 SessionStore、filesystem/in-memory storage 与 retention policy。两个 facade 都使用显式 named export，不存在 package 根 barrel。

## 内部结构

```text
manager.ts       Session lifecycle orchestration
activity.ts      text/thinking activity buffering 与 listener fan-out
interactions.ts  HITL interaction coordinator
continuation.ts  durable continuation persistence/restart restore
store.ts         in-memory Session state/retention
storage.ts       durable metadata/report/continuation storage
types.ts         Session public lifecycle contracts
```

Session 依赖 Harness 已有的低层 contract：

- `@rpa/harness/execution`：run request/result/activity/live control；
- `@rpa/harness/governance`：workspace activity reservation；
- `@rpa/harness/interaction`：typed HITL state machine；
- `@rpa/harness/report`：sanitized durable run report。

这些依赖都是单向的，Session 不 deep-import Harness internals。

## 生命周期

```text
running
 -> paused
 -> completed | failed | cancelled | interrupted
```

SessionManager 负责 pause/resume/cancel、reservation 协调、run report、live Pi steer/followUp/abort，以及把具体生命周期工作委托给内部 coordinator。

`activity.ts` 单独持有 streaming text/thinking delta 合并、flush timer 与 listener fan-out；Manager 不重新实现 buffering。

`interactions.ts` 持有 approval/clarification/recovery/takeover request、decision、expiry、human-control stage 与 orphan 判定。它通过 Harness InteractionService 操作 typed interaction，而不是把 HITL 降级成自由文本 prompt。

`continuation.ts` 持有 settle 时 continuation image 替换/导出，以及 restart 时 load/restore/validate、重新获取 task reservation。Manager 不直接调用 continuation storage API。

## Storage boundary

Session runtime 与 persistence facade 分开：

```text
runtime -> Session lifecycle/state
storage -> durable metadata/report/continuation + retention/store
```

Service composition 可以同时使用二者，但 Workbench 只需要 `runtime`。这避免 document runtime 因 Session persistence 实现而扩大依赖面。

## 关键不变量

1. Session、Chat、AutomationRun 是不同 identity/lifecycle。
2. Session package 不拥有 HTTP/Action transport；这些属于 `@rpa/service`。
3. Session package 不拥有 Workbench document state；这些属于 `@rpa/workbench`。
4. activity buffering、interaction lifecycle、continuation restore 各自有独立 coordinator，SessionManager 只编排。
5. workspace activity reservation 的 policy/implementation 属于 Harness Governance；Session 只消费 capability。
6. durable report 使用 Harness sanitized report contract，不持久化 raw model/tool secret payload。
7. Harness 不 re-export Session lifecycle。

## 相关文档

- `docs/Runtime/AgentSession.md`
- `docs/Runtime/Interaction.md`
- `docs/Runtime/Continuation.md`
- `docs/Architecture/Packages/Harness.md`
- `docs/Architecture/Packages/Service.md`
