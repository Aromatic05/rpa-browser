# `@rpa/semantics` 页面业务语义层

## 定位

`@rpa/semantics` 位于 `@rpa/snapshot` 之上，把结构事实映射成业务可理解的 Entity Rules / Semantic Bindings。

```text
snapshot structural truth
        |
        v
semantic query / binding
        |
        v
Entity Rules runtime / DSL / Product EntityRef
```

它不负责持久化 Workflow，也不执行浏览器动作。

## Public facade

```text
@rpa/semantics/query
@rpa/semantics/binding
@rpa/semantics/control
@rpa/semantics/entity
@rpa/semantics/annotator
```

## QueryPlan

`src/query/` 把 Entity Rule match artifact 编译成 typed QueryPlan，并在 Snapshot component/node domain 上执行。

主要 domain：

- form；
- table；
- generic canonical node。

编译与执行分开：

```text
rule artifact
  -> compileEntityRuleQueryPlan
  -> QueryPlan
  -> executeEntityRuleQueryPlan(snapshot)
  -> exact/diagnostic result
```

非法 match key、非法 cardinality 或无法表达的规则应该在 compile/save 阶段失败，不等到第一次运行。

## Semantic binding

`src/binding/` 把 QueryPlan 结果和 annotation 合并成 `SemanticLayer` / `SemanticBindings`：

- business entity；
- field/action；
- row action；
- primary key；
- semantic suggestions；
- diagnostics。

Binding 必须保留实际 component/node scope，不能只按 profile/name 全局合并。

## Step Entity Rules control

`src/control/selection.ts` 定义 step 级 Entity Rules selection/control。它让上层执行器能够明确选择 explicit/auto/inherit/disabled 等语义，而不是把 profile selection 隐藏在 selector fallback 中。

## Cross-app contracts

`src/contracts/*.d.ts` 与 public `entity` / `annotator` facade 提供 Extension 和后端都要理解的稳定 contract：

- Entity Rule presentation；
- Annotator projection/draft/selection；
- 保存与验证 payload。

这些 contract 可以跨 app 使用，但不包含后端 runtime object。

## 不拥有的能力

- `page.yaml/match.yaml/annotation.yaml` filesystem persistence：executor workflow；
- PageSession：executor；
- Agent/Product EntityRef registry：harness；
- Annotator Vue UI：`app/extension`；
- canonical DOM capture：snapshot。

## 关键不变量

1. semantics 只依赖 snapshot，不反向依赖 executor/harness。
2. 业务语义必须基于 canonical structure，而不是独立 DOM finder。
3. QueryPlan compile/save 要尽早拒绝不可执行规则。
4. binding 结果必须保留 scope 与诊断证据。
5. cross-app contract 不携带 Playwright Page/Locator。

## 相关文档

- `Runtime/EntityRules.md`
- `Runtime/Annotator.md`
- `Architecture/Packages/Snapshot.md`
