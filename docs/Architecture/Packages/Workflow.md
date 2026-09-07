# `@rpa/workflow` Artifact 与持久化边界

## 定位

`@rpa/workflow` 是 workspace-scoped automation artifact 的持久化与 mutation transaction owner。它拥有 Workflow aggregate、artifact codec、filesystem layout、revision/CAS、Entity Rules artifact validation/export 与 mutation lock，但不拥有 Browser/Page、Runner、Workspace aggregate 或 Control lifecycle。

直接依赖：

```text
script   shared
   \       /
    workflow
```

其中 `@rpa/script` 提供 Step/Checkpoint/Effect 的纯程序 contract，`@rpa/shared/storage` 提供 directory-lock primitive。Workflow 不依赖 `@rpa/executor`。

## Public facade

```text
@rpa/workflow/artifact
@rpa/workflow/storage
```

### `artifact`

负责可持久化 artifact 的稳定模型、validation、revision 与纯 provider adapter：

- `WorkflowArtifact` / `WorkflowArtifactKind`；
- `WorkflowDsl` / `WorkflowCheckpoint` / `WorkflowRecording` / `WorkflowEntityRules`；
- `CheckpointProvider` adapter；
- Entity Rules import/validation/export index；
- semantic artifact revision。

它描述“持久化什么、如何验证”，不负责 filesystem codec 或 Browser execution。

### `storage`

负责 Workflow aggregate 与 filesystem lifecycle：

- `Workflow`；
- create/load/ensure/list/copy/rename/delete；
- workflow root/manifest path；
- `WorkflowError`；
- artifact filesystem codec；
- filesystem mutation lock；
- batch mutation / catalog / inventory contracts。

调用者不能通过 facade 传入任意 filesystem path 绕过 artifact codec 与 containment boundary。

## Source structure

```text
artifact/
├── checkpoint.ts          Checkpoint model/provider adapter
├── dsl.ts                 DSL artifact model
├── recording.ts           Recording artifact model
├── entity_rules.ts        Entity Rules model/import/validation
├── entity_rule_exports.ts Entity Rules export index
├── revision.ts            semantic revision
├── contracts.ts           artifact union/kind
├── error.ts               Workflow domain error
└── name.ts                artifact identity validation

storage/
├── codecs/                Checkpoint/DSL/Recording/Entity Rules filesystem codecs
├── workflow.ts            Workflow aggregate + lifecycle
├── fs.ts                  canonical filesystem boundary
├── transaction.ts         mutation lock + rollback snapshot
└── store.ts               named artifact store primitive

public/                     artifact/storage facade
```

内部依赖只有 `storage -> artifact`；`artifact/` 禁止反向依赖 filesystem/storage。整个 Workflow 源码图保持无环。

## Ownership relation

```text
@rpa/script        pure Program contracts
      ↓
@rpa/workflow      artifact/storage
      ↓ consumed by
@rpa/executor      execution adapters
@rpa/workspace     Workspace composition
@rpa/harness       authoring/library/workbench services
app/agent          process composition/tests
```

`workspace.name === workflow.name` 仍是 runtime identity 不变量，但 Workflow artifact 不持有 Workspace/Browser runtime object。

## 关键不变量

1. Workflow package 不依赖 Executor/Workspace/Control/Harness。
2. Script/Snapshot 低层不能反向读取 Workflow filesystem。
3. runtime effect 执行不重新读取可变 artifact 文件；Executor 先物化 execution closure。
4. artifact revision/CAS compare 与 mutation 在同一 Workflow lock 内完成。
5. filesystem path 必须 canonical-containment 于 workflow root。
6. public surface 只有 `artifact` 与 `storage`，均为显式 named export。
7. Workflow checkpoint artifact 与 Task runner durable checkpoint 是两个独立 domain。

## 相关文档

- `docs/Contract/ArtifactContract.md`
- `docs/Runtime/Workflow.md`
- `docs/Architecture/Packages.md`
- `docs/Architecture/Packages/Executor.md`
- `docs/Architecture/Packages/Workspace.md`
