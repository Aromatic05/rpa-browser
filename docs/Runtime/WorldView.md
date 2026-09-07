# WorldView 与浏览器世界版本

## 定位

`packages/agent/harness/src/worldview/` 给 Agent debugger/transaction 提供一个很窄的 World abstraction。它不替代 Snapshot；它把当前 PageSession pin 成“某 workspace/tab 在某 capture revision 的世界状态”。

## WorldView

```ts
{
  workspaceName
  tabName
  pageUrl
  revision: {
    pageEpoch
    captureRevision
  }
  entry: PageSnapshotSessionEntry
}
```

`entry` 是已经冻结/管理的 PageSession capture，不是 live DOM handle。

## Pin

`createWorkspaceWorldViewSource(...).pin()`：

```text
resolve workspace/tab
 -> ensureFreshPageSession
 -> return exact pageEpoch/captureRevision + PageSession entry
```

因此一个 WorldView 的含义是“执行时明确观察过的页面事实”，不是当前 Page 的懒引用。

## Descriptor

需要持久化/比较时使用 `WorldViewDescriptor`：

```text
workspaceName
tabName
pageUrl
pageEpoch
captureRevision
```

避免把整个 Snapshot/PageSession 序列化进 continuation/savepoint metadata。

## Revision semantics

### captureRevision

同一文档 epoch 内页面重新采集时递增。

### pageEpoch

导航/新文档导致 identity 变化。

因此比较不能只看 revision 数字：

```text
same pageEpoch + same captureRevision = exact same observed revision
```

不同 epoch 即使 revision 都是 1，也不是同一个 World。

## Diff

`worldview/diff.ts` 用 canonical Snapshot facts 计算两个 WorldView 的可解释变化。Debugger 用它验证：

- savepoint 到 current 是否有 drift；
- compensation 后 residual diff；
- continuation restore 时是否仍在同一 World lineage。

它不是 UI DOM diff，也不靠 screenshot 像素差判断 transaction correctness。

## Debugger integration

### Effect

```text
before effect: pin World A
execute effect
 after effect: pin World B
journal A -> B
```

### Savepoint

保存 World descriptor + effect sequence。

### Rollback

执行 compensation 后重新 pin真实 World，再与 savepoint World 比较。只有验证恢复才返回 physical_verified/compensated。

### Continuation restore

持久 image 保存 pause World descriptor。重启后 rehydrate 前先 pin当前 live World：不匹配 -> `ERR_CONTINUATION_WORLD_CONFLICT`。

## Agent tool trace

AgentTrace 只保存 World revision/freshness摘要，不持有完整 WorldView。完整 view 属 debugger/transaction，避免普通 tool trace 过大。

## 关键不变量

1. WorldView 是 pinned observation，不是 live DOM proxy。
2. pageEpoch 与 captureRevision 联合构成 revision identity。
3. rollback/restore 通过真实重新观察验证。
4. 持久 metadata 使用 descriptor，不序列化整个 PageSession。
5. WorldView 不产生 effect，只描述/比较 World。
