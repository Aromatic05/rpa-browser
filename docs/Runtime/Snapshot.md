# Snapshot V2 运行时

## 定位

`@rpa/snapshot` 是浏览器页面的 **canonical structural observation layer**。它负责：

```text
PageObservation
relation / ownership / locator indexes
Control components
Form components
Table components
canonical executable locator
```

它**不拥有 Workflow、Entity Rules artifact、Agent、DSL runtime 或业务 semantic binding**。

业务语义计算位于 `@rpa/script/query` / `@rpa/script/binding`；PageSession、projection、Entity Rules runtime integration 位于 `@rpa/executor`。

## 分层

```text
Browser / DOM / runtime / a11y capture
          ↓
@rpa/snapshot
  PageObservation
  indexes
  Control/Form/Table structural components
          ↓
@rpa/script
  QueryPlan / SemanticBindings
          ↓
@rpa/executor
  PageSession / projection / runtime entity view
```

这个方向是单向的：Snapshot 不得反向 import script/executor。

## Canonical observation

`PageObservation` 包含：

- `pageEpoch`
- `captureRevision`
- scope forest
- canonical nodes
- geometry/activity/runtime/a11y facts
- evidence/diagnostics

Observation 是不可变事实。导航切换 document 时 `pageEpoch` 变化；同一 document 内刷新 capture 时 revision 递增。

Canonical node identity 不允许在执行阶段通过“相似 selector”偷偷替换成另一个节点。

## Indexes

### Relation

解析 IDREF、ownership、结构关系等 canonical relation。

### Locator

为 canonical node 构建 scope-aware executable locator，包括 frame/shadow scope path 与 identity fingerprint。

执行时 `resolveExecutableLocator` 会验证：

- observation identity；
- target anchor remap；
- scope host 唯一性；
- live selector 唯一性；
- fingerprint identity。

结果区分 `resolved / unresolved / ambiguous / stale`。

### Ownership

描述结构/组件 ownership，避免 form/table/control 在 wrapper、portal、fixed clone 等页面结构中错误合并。

## Control / Form / Table

Snapshot structural component 只表达页面结构事实：

```text
Control: capability / option / trigger / control node
Form: fields / actions / ownership
Table: rows / columns / controls / hierarchy / pagination structure
```

`businessTag`、Entity Rule profile、业务 actionIntent 等属于 semantic 层，不进入 Snapshot structural owner。

## Atomic action boundary

`@rpa/snapshot/control` 提供 canonical atomic action target：

```text
nodeId / selector
-> current ControlSnapshot
-> canonical node
-> required capability
-> owning control
-> canonical locator
-> live identity validation
-> Playwright Locator operation
```

selector 只是输入 convenience，不能绕过 Snapshot 直接成为长期执行 identity。

详见 `Runtime/TargetResolve.md`。

## PageSession

PageSession 当前属于 `@rpa/executor/session`，不是 Snapshot package 自身。

它组合：

- 当前 Snapshot capture；
- selected semantic rules；
- SemanticBindings；
- selection/manual binding state；
- dirty/refresh lifecycle。

浏览器 mutation 后会标记 session dirty；后续 query/projection 按规则 refresh。导航会使旧 epoch-bound anchor/content ref 失效。

## `browser.snapshot`

Step executor 输出 `SnapshotProjection`。主要参数：

```text
mode: overview | interaction | annotation | debug | full
refresh
contain
depth
filter
diff
```

Projection/runtime integration 归 `@rpa/executor/projection`，其事实来源仍是 Snapshot V2 + semantic layer。

`schemaVersion` 当前为 2，不承诺旧 V1 JSON path。

## contentRef

较大文本使用 epoch-bound `contentRef`，通过 `browser.get_content` 获取。页面 epoch 改变后旧 ref 必须失效，不能从新的页面读取“同 id”内容。

## Query / Semantic computation

- raw structural query：基于 Snapshot V2 canonical data。
- Entity Rules QueryPlan：`@rpa/script/query`。
- runtime business entity view：`@rpa/executor/session`。
- DSL semantic symbols：executor linker 消费 Entity Rules export。

因此不要重新建立一个 Snapshot 内的“业务 entity index”。

## Diff

`diff=true` 只有在 baseline identity 明确时生成 semantic diff。以下情况回退 full：

- 无 baseline；
- pageEpoch 改变；
- identity/结构变化无法安全表达。

full fallback 是 truthful result，不是错误。

## V1 边界

生产链路不恢复旧：

```text
snapshot.data.root
snapshot.data.nodeIndex
snapshot.data.entityIndex
snapshot.data.locatorIndex
snapshot.data.contentStore
```

替代：

- canonical observation/projection：Snapshot V2
- query：`browser.query`
- target authoring evidence：`browser.capture_resolve`
- large text：`contentRef` + `browser.get_content`
- business semantics：Entity Rules / SemanticBindings
- executable action：canonical control/locator boundary

## Public package surface

Snapshot 的跨包调用只通过精确 facade：

```text
@rpa/snapshot/model
@rpa/snapshot/analysis
@rpa/snapshot/capture
@rpa/snapshot/replay
@rpa/snapshot/relation
@rpa/snapshot/locator
@rpa/snapshot/control
@rpa/snapshot/form
@rpa/snapshot/table
```

禁止 consumer deep-import `packages/core/snapshot/src/...`。

## 排障

- capture 缺事实：先看 observation completeness / diagnostics。
- locator stale：检查 pageEpoch/captureRevision 与 live fingerprint。
- form/table 组装错误：检查 component ownership/relation evidence。
- business entity 缺失：转到 Entity Rules / SemanticBindings 排查，不在 Snapshot 内加业务 fallback。
