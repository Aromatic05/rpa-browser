# `@rpa/annotator` Page Knowledge Authoring Adapter

## 定位

`@rpa/annotator` 是 workspace-scoped Page Knowledge / Entity Rules authoring 的后端 adapter owner。它负责 Annotator Action controller、Canvas draft validation/materialization 与 legacy canvas protocol adapter，但不拥有 Snapshot capture、PageSession store、Entity Rules runtime、Workflow filesystem 或 Runner execution engine。

直接依赖：

```text
executor   runner   script   shared   snapshot   workflow
    \        |        |         |         /
                       annotator
```

Annotator 通过 `@rpa/runner/runtime|session` 与 Executor 的 `annotator/context/rules/session` substrate 组合现有 runtime；Executor 不反向依赖 Annotator。

## Public facade

```text
@rpa/annotator/runtime
```

只暴露：

- `createAnnotatorController`
- `CreateAnnotatorControllerInput`

不公开内部 draft/materialize/legacy helper。

## Source structure

```text
src/core/
├── controller.ts   Action routing / projection/check/save orchestration
├── draft.ts        CanvasDraft validation + semantic evaluation
├── materialize.ts  canonical target -> Entity Rules draft mutation
├── legacy.ts       canvas-v1 compatibility adapter
└── index.ts

src/public/runtime.ts
```

源码图必须无环。

## Dependency boundary

Annotator DTO（`AnnotatorDraft` / `AnnotatorTarget` / reply payload）由 `@rpa/shared/annotator` 定义，不由 Executor 转手复制。

运行时依赖：

```text
@rpa/executor/annotator  canonical projection / point picking
@rpa/runner/session        PageSession refresh
@rpa/executor/session      PageSnapshotSession selection/storage contracts
@rpa/executor/rules      Entity Rules provider/runtime port/domain inference
@rpa/runner/runtime       RunStepsDeps
@rpa/executor/context    workspace-scoped Action context
```

`@rpa/executor/annotator` 只表示 Executor 内的 Snapshot projection substrate；上层 authoring controller 的 owner 是 `@rpa/annotator`。

## Workspace composition

`@rpa/workspace` 创建 `EntityRulesRuntime` 时注入 `createAnnotatorController(...)`。Annotator 不持有 WorkspaceRegistry，也不自行选择别的 Workspace。

## 关键不变量

1. Executor 不依赖 Annotator package。
2. Annotator 不 deep-import Executor implementation。
3. Canvas semantic input 必须 materialize 到 canonical Snapshot/PageSession target，不以 raw selector 作为最终 identity。
4. open/check 不偷写 Workflow；save 通过 Workflow revision/CAS。
5. DTO authority 是 `@rpa/shared/annotator`。
6. public surface 只有 `runtime` 一条显式 facade。

## 相关文档

- `docs/Runtime/Annotator.md`
- `docs/Runtime/EntityRules.md`
- `docs/Runtime/Snapshot.md`
- `docs/Contract/ArtifactContract.md`
- `docs/Architecture/Packages/Executor.md`
- `docs/Architecture/Packages/Workspace.md`
