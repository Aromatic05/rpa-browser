# `@rpa/snapshot` 页面结构事实层

## 定位

`@rpa/snapshot` 负责把真实页面采集为**稳定、可验证、可执行定位的结构事实**。它不解释业务实体，不读取 Workflow，不知道 Agent。

核心链路：

```text
Playwright Page
   -> RawPageCapture
   -> PageObservation
   -> analysis / relation / ownership
   -> canonical locator index
   -> control / form / table components
```

`@rpa/script/query` 与 `@rpa/script/binding` 在这个结构事实层之上计算业务含义。

## Public facade

```text
@rpa/snapshot/capture
@rpa/snapshot/model
@rpa/snapshot/analysis
@rpa/snapshot/relation
@rpa/snapshot/locator
@rpa/snapshot/control
@rpa/snapshot/form
@rpa/snapshot/table
@rpa/snapshot/replay
```

## Observation model

`src/observation/model/` 定义 canonical `PageObservation`。

重要概念：

- `pageEpoch`：页面文档身份；
- `captureRevision`：同一 epoch 内的采集版本；
- canonical node id；
- tree scope（document/frame/shadow）；
- geometry；
- runtime state；
- exact identity anchor；
- relation/semantic role 基础事实。

Observation 构建后被冻结，消费者不能通过修改对象改变历史 capture。

## Capture

`src/observation/capture/` 从 Playwright Page 收集：

- DOM / frame / shadow tree；
- geometry；
- accessibility/runtime state；
- scope 信息；
- 页面 identity。

Capture 的职责是尽可能忠实记录事实。缺失信息必须表现为 incomplete/partial，而不是编造默认事实。

## Analysis

`src/observation/analysis/` 负责从 raw observation 计算：

- activity facts；
- candidate；
- quotient；
- diagnostics；
- invariant validation。

分析仍然是结构层，不把“订单”“供应商”等业务 noun 注入 Observation。

## Relation / ownership indexes

`src/indexes/relation/` 与 `src/indexes/ownership/` 把 DOM/A11y 关系收敛成可查询的 typed index。

这些 index 是 component assembly 的输入，同时给 diagnostics 提供可解释 evidence。

## Canonical locator

`src/indexes/locator/` 负责：

```text
canonical node
   -> canonical locator
   -> scope path
   -> live locator execution
   -> identity verification
```

`resolveExecutableLocator` 不只是重新跑 selector。执行时会检查：

- locator 是否属于当前 observation revision；
- scope host 是否仍然存在且唯一；
- exact identity anchor 能否在刷新后 remap；
- locator 是否仍然唯一；
- fingerprint 是否仍对应同一节点。

因此结果可能是：

```text
resolved | unresolved | ambiguous | stale
```

不能用“取第一个匹配”作为 fallback。

## Control component

`src/components/control/` 把 canonical nodes 组装成可执行 control：

- input/textarea/button/link；
- select/radio/checkbox；
- popup/custom select；
- capability：click/fill/focus/open_popup 等。

原子操作 `executeAtomicClick/fill/type/...` 会先解析 canonical target，再调用真实 Locator，并在需要时做执行后验证。

## Form / Table component

`src/components/form/` 与 `src/components/table/` 在结构证据上组装表单和表格：

- field ownership；
- action ownership；
- table columns/rows/actions/pagination；
- explicit/derived boundary；
- ambiguity diagnostics。

它们仍不携带业务 `businessTag/entityKey`；这些由 script semantic layer 绑定。

## Replay corpus

`src/observation/replay/` 用冻结 capture 验证 Observation/analysis/component 的确定性与性能。Development baseline 位置见 `docs/Development/baselines/`。

## 与 script/executor 的边界

```text
snapshot:  页面结构事实 + canonical executable target
script:    业务 binding / Entity Rules query
executor:  PageSession / Step / runtime orchestration
```

如果一个模块需要 Workflow profile、businessTag、DSL 或 workspace，它不属于 `@rpa/snapshot`。

## 关键不变量

1. Snapshot 不包含业务 fallback。
2. exact identity 失败必须暴露 stale/ambiguous/unresolved。
3. scope 不能跨 frame/shadow 偷偷退化成全局 selector。
4. Observation 不可变。
5. component 必须由证据组装，不能为了“可执行”捏造 ownership。

## 相关文档

- `Runtime/Snapshot.md`
- `Runtime/TargetResolve.md`
- `Architecture/Packages/Script.md`
