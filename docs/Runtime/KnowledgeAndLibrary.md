# Library、Knowledge Seam 与 Agent 资产发现

## 定位

Harness 的 Knowledge 大域内部有三个相关层次：

```text
packages/agent/harness/src/knowledge/library/   durable asset metadata/validation
packages/agent/harness/src/knowledge/guidance/  reusable guidance catalog
packages/agent/harness/src/knowledge/discovery/ Agent-facing compact discovery seam
```

Knowledge seam 的公开入口是 `@rpa/harness/knowledge`；运行时 `@rpa/harness/execution` 不再顺带暴露 catalog/inspect/tool contract。

目标是让 Agent 能发现 Automation/Procedure/Recovery/Page Knowledge/Demonstration，但不在每个模型 turn 中注入整个 workflow。

## Library asset kinds

```text
automation
procedure
recovery
demonstration
page_knowledge
```

每个 summary 共有：

```text
name/title
updatedAt
revision
dependencies[]
health
capabilities
```

再按类型补充 purpose、inputs/outputs、trigger/policy、step count、page applicability、Entity/field/action counts 等。

## Capability truth

Library summary 明确记录能力，而不是因为“资源存在”就假设 Agent 能用：

```text
runtimeApplied
callableFromDsl
agentDiscovery
runnerRecovery
agentRecovery
replayable
modelLoadSeam
```

能力字段描述“谁直接消费这个资产”，而不是简单的完成/未完成布尔值。例如 Recovery 当前 `runnerRecovery=true`、`agentRecovery=false`：它会被 ordinary runner **以及 retained Agent runtime 通过共享 recovery service 自动应用**，但模型本身不会加载 Recovery body 或显式调用它，因此不宣称 `agentRecovery/modelLoadSeam`。

## Dependency graph

`library/dependency_graph.ts` 从真实 DSL/checkpoint/Entity Rules references 生成资产 DAG。

依赖类型限于：

```text
procedure
recovery
page_knowledge
```

Demonstration 是 evidence/replay asset，不自动成为 Automation semantic dependency。

## Validation evidence

`AssetValidationEvidence` 记录：

```text
asset kind/name/revision
outcome
resolved dependency revisions
codes/message
validatedAt
```

Health 只能基于 evidence/当前 revision 推导：

```text
ready
needs_review
broken
unknown
```

UI 不能仅凭文件存在就把 health 写成 Ready。

## Body loading

Library 默认 `list/summary` 返回 compact metadata。

`loadBody` 是显式重操作：

- Automation -> source；
- Procedure -> body.dsl；
- Demonstration -> steps；
- Recovery/Page Knowledge 某些 raw body load route 可以明确 unsupported。

这避免 catalog 变成全仓库 prompt dump。

## Knowledge seam

Agent-facing knowledge 提供：

```text
catalog
inspect
```

### Catalog

只给模型：

- compact identity；
- meaning；
- applicability；
- dependencies；
- capability/health 摘要。

### Inspect

只有 Agent 明确选择某资产后才加载细节，例如：

- DSL source/body；
- Page Knowledge entity schema；
- Recovery trigger/policy；
- Demonstration metadata。

这种 `catalog -> inspect` 结构是 context-budget 设计的一部分。

## Page Knowledge live access

`binding/factory.ts` 给 Knowledge seam 注入 lazy Entity Rules port：直到第一次 inspect 才从真实 Workspace executor context resolve committed provider。

原因：Service binding factory 构造 Agent service 时 Workspace aggregate 可能还没有完成注册。这里使用 deferred lookup，而不是制造一个假的 provider snapshot。

## Product Library

Product/Workbench Library projection 复用上述 summary，但进一步裁剪成用户-facing 信息。Raw Step、selector、resolve sidecar 不出现在普通 Library。

## 关键不变量

1. catalog 默认只暴露 compact metadata。
2. raw body 必须显式 inspect/load。
3. health 必须有 validation evidence。
4. capabilities 允许表达不同执行路径成熟度。
5. Demonstration 不自动成为 DSL dependency。
6. Entity Rules provider 从真实 workspace lazy resolve，不伪造。
7. Library metadata 不等价于 model context source of truth。
