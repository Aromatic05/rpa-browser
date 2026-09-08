# `@rpa/authoring` Human Authoring Runtime

## 定位

`@rpa/authoring` 位于 `packages/agent/authoring/`，拥有需要人工参与的结构化 authoring/runtime 能力：操作录制与示教、页面语义标注，以及 Page Knowledge / Entity Rules 的人工维护入口。

它把原先分散的 Annotator 与 Recording 合成一个大功能边界，并把 `entity_rules.*` 的人工 CRUD / Annotator 路由从 Executor 中移出。Executor 仍拥有 Entity Rules 的运行时 provider、matching、page capture 与 step selection semantics。

直接依赖：

```text
executor   runner   script   shared   snapshot   workflow
    \        |        |         |         /
                       authoring
```

Executor/Runner 不反向依赖 Authoring。

## 子域

```text
src/
├── annotator/   canonical annotation、projection-v1 protocol parsing、draft evaluation、materialization
├── entity/      Page Knowledge / Entity Rules CRUD 与 Annotator Action routing
├── recording/   human demonstration recording、Replay、checkpoint teaching
└── public/      exact package facades
```

这三个子域属于同一类“大的人参与能力”，而不是三个独立 package：

- `annotator`：人在真实页面上确认结构和业务语义；
- `entity`：把人工编辑结果保存/读取为 Page Knowledge / Entity Rules artifact；
- `recording`：把真人操作转成可持久化 Step、Procedure/Recovery，并可 Replay。

顶层生产依赖保持：`annotator -> entity`，`recording` 与另外两者独立；整个 Authoring 源码图必须无环。

## Public facades

```text
@rpa/authoring/annotator
@rpa/authoring/entity
@rpa/authoring/recording
@rpa/authoring/capture
@rpa/authoring/checkpoint
```

这些是一个 package 内的大功能面，不是独立 package。

### `annotator`

只暴露 `createAnnotatorController` 与构造输入。DTO authority 仍是 `@rpa/shared/annotator`，canonical projection/picking substrate 仍由 Executor 提供。

内部 `annotator/protocol.ts` 是 projection-v1 wire protocol 的唯一 fail-closed parser：discriminator、action payload whitelist、draft/semantic/scalar validation 都在这里完成；`annotator/controller.ts` 只消费 typed payload 并执行 open/pick/apply/check/save 业务控制。canvas-v1 仍通过 `annotator/legacy/control.ts` 适配。

### `entity`

暴露 `createEntityAuthoringControl`。它处理：

```text
entity_rules.list
entity_rules.get
entity_rules.save
entity_rules.delete
entity_rules.annotator.*
```

它不执行 Entity Rules matching。运行时执行入口仍是 `@rpa/executor/rules` 的 `createEntityRulesRuntime()`。

### `recording` / `capture` / `checkpoint`

`recording` 是 Workspace 录制/Replay lifecycle；`capture` 是 recorder payload、snapshot/target binding/enrichment；`checkpoint` 是人工 Procedure/Recovery 录制。

Recording 内部继续保持：

```text
recording/control.ts
├── capture/control.ts      record.event
├── checkpoint/control.ts   checkpoint.record.*
├── replay/control.ts       play.start / play.stop
└── ordinary record.*       start/stop/get/save/load/clear/list
```

## Entity runtime boundary

必须区分“人怎么维护知识”和“运行时怎么使用知识”：

```text
@rpa/authoring/entity
  list/get/save/delete
  annotator routing
          |
          v
Workflow Entity Rules artifact
          |
          v
@rpa/executor/rules
  provider / matcher / execute / executePage
  presentation / step-control
```

因此：

1. Executor 不拥有 `entity_rules.*` 人工 CRUD Action handler。
2. Authoring 不拥有 Entity Rules matcher/provider runtime。
3. `createEntityRulesRuntime()` 没有 `handle()`，也不接收 Annotator port。
4. `createEntityAuthoringControl()` 只处理人工 Action control，不提供 execute/executePage。

## Workspace ownership

Workspace 明确分成两类组合槽位：

```text
workspace.executor
  dsl
  checkpoint
  entityRules   # runtime semantics
  runner
  mcp

workspace.authoring
  recording
  entity        # human-facing control
```

`toExecutorWorkspaceContext()` 只投影 `workspace.executor.entityRules`；Authoring 不泄漏进 Executor context。

## Recording build ownership

Recorder payload 源码和生成物属于 Authoring/Recording：

```text
packages/agent/authoring/src/recording/capture/payload/
packages/agent/authoring/src/recording/capture/payload.bundle.js
packages/agent/authoring/src/recording/capture/payload.bundle.js.map
```

`pnpm --filter @rpa/authoring build:payload` 负责构建，生成物保持 git ignored；Agent build 只负责复制产品资源。

## 关键不变量

1. Authoring 是大的人参与能力 package，不把 `annotator` / `recording` / `entity` 再机械拆包。
2. Executor 与 Runner 不依赖 Authoring。
3. Annotator 的最终 identity 必须来自 canonical Snapshot/PageSession，不以 raw selector 作为持久 identity。
4. Recording Replay 不实现第二套 Step executor，继续通过 Runner。
5. Entity save 经过 Workflow revision/CAS；open/check/recognize 不偷写 artifact。
6. Recording artifact 持久化只经过 Workflow facade。
7. Workspace object ownership 与 package ownership一致：人工控制在 `workspace.authoring`，执行语义在 `workspace.executor`。

## 相关文档

- `docs/Runtime/Annotator.md`
- `docs/Runtime/EntityRules.md`
- `docs/Runtime/Recording.md`
- `docs/Runtime/Replay.md`
- `docs/Runtime/TargetResolve.md`
- `docs/Architecture/Packages/Executor.md`
- `docs/Architecture/Packages/Workspace.md`
- `docs/Contract/ArtifactContract.md`
