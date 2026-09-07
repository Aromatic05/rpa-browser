# Artifact 契约

## 概述

Workflow 是 workspace-scoped artifact persistence boundary，当前实现归属独立 `@rpa/workflow` package：

- artifact facade：`@rpa/workflow/artifact` → `packages/core/workflow/src/public/artifact.ts`
- storage facade：`@rpa/workflow/storage` → `packages/core/workflow/src/public/storage.ts`
- persistence implementation：`packages/core/workflow/src/`
- runtime lifecycle/control：`packages/agent/control/src/workspace/control.ts` 与 `@rpa/workspace` single-workspace controls

`workspaceName === workflowName` 是运行时 identity 不变量，但 Workflow artifact 本身不持有 Browser/Page runtime object。

## 根目录

`packages/core/workflow/src/storage/fs.ts` 定义 workflow root：

1. 若设置 `RPA_WORKFLOW_ROOT`，使用该绝对化目录。
2. 否则使用 `path.resolve(process.cwd(), '.artifacts', 'workflows')`。

通过 `pnpm` 从 `app/agent` 运行时，默认通常落在：

```text
app/agent/.artifacts/workflows/
```

测试/E2E 应优先显式设置 `RPA_WORKFLOW_ROOT` 到隔离临时目录。

## Workflow 目录

```text
<workflow-root>/<workflowName>/
├── workflow.yaml
├── dsls/
│   ├── <dslName>.dsl
│   └── <dslName>.resolve.yaml
├── recordings/
│   └── <recordingName>/
│       ├── recording.yaml
│       ├── steps.yaml
│       └── step_resolve.yaml
├── checkpoints/
│   └── <checkpointId>/
│       ├── checkpoint.yaml
│       ├── checkpoint_resolve.yaml
│       ├── checkpoint_hints.yaml
│       └── body.dsl                  # 仅 body metadata 指向时存在
├── entity_rules/
│   └── <profileName>/
│       ├── match.yaml
│       ├── annotation.yaml
│       └── page.yaml                 # 可选
└── .locks/                           # runtime transaction internals
```

`steps/`、单数 `dsl/` 与 scene-based 主路径已经不是当前主格式。

## Workflow manifest

`workflow.yaml` 当前 schema：

```ts
type WorkflowManifest = {
  version: 1;
  name: string;
  entry: { dsl: string };
  createdAt: number;
  updatedAt: number;
  catalog: WorkflowCatalogItem[];
};
```

约束：

- `name` 必须与目录/Workspace identity 一致。
- `entry.dsl` 是默认 DSL 的唯一 authority，默认新 workflow 为 `main`。
- `catalog` 是 cache/display metadata，不是 artifact existence 的 authority。
- artifact 是否存在由 `dsls/recordings/checkpoints/entity_rules` 的真实文件决定。
- stale catalog item 不得让已删除 artifact 重新出现；部分损坏 artifact 必须报告 invalid，而不是静默消失。

## Artifact kinds

当前持久化 kind：

```text
dsl
recording
checkpoint
entity_rules
```

所有 workflow/artifact 名称使用同一安全边界：必须匹配安全 artifact-name 规则，禁止空名、`.`、`..`、路径分隔符和 traversal。

所有读写路径都必须 canonical-containment 于目标 workflow root。

## DSL

```text
dsls/<name>.dsl
dsls/<name>.resolve.yaml
```

实际目录名为 `dsls/`。`<name>.resolve.yaml` 保存 Step resolve sidecar；读取 DSL 时缺失 sidecar 可解释为无 resolves，但存在且格式错误的 sidecar 必须使 artifact invalid。

`workflow.yaml.entry.dsl` 决定 `dsl.get/save/test/run` 的默认目标；不能在 entry DSL 丢失时随意 fallback 到另一个 DSL。

## Recording

```text
recordings/<name>/recording.yaml
recordings/<name>/steps.yaml
recordings/<name>/step_resolve.yaml
```

`recording.yaml.recordingName` 必须与 artifact name 一致。`steps.yaml` 只保存 canonical Step 字段，不持久化 runtime-only result/locator object。调试环境可通过 `RPA_RECORD_DEBUG_STEPS=1` 额外写 `steps.debug.yaml`，该文件不是正式 artifact contract。

## Checkpoint / Procedure / Recovery

```text
checkpoints/<id>/checkpoint.yaml
checkpoints/<id>/checkpoint_resolve.yaml
checkpoints/<id>/checkpoint_hints.yaml
checkpoints/<id>/body.dsl
```

约束：

- `checkpoint.id === artifact name`。
- `checkpoint.yaml` 是 metadata/source-of-truth。
- `body.dsl` 只有在 checkpoint body metadata 声明 `language: dsl` 且 `source: body.dsl` 时才允许存在。
- metadata 要求 body 时缺失 `body.dsl` 为 invalid；没有 body metadata 却残留 `body.dsl` 也为 invalid。
- runtime 接收已加载的 checkpoint/body/resolves，不在执行阶段重新读取 YAML。

## Entity Rules / Page Knowledge

```text
entity_rules/<profile>/match.yaml
entity_rules/<profile>/annotation.yaml
entity_rules/<profile>/page.yaml     # optional
```

当前 canonical schema 为 V2：

- `match.version = 2`
- `annotation.version = 2`
- `page.kind` 可为 `form/table/dialog/list/panel/toolbar/kv`

V1 entity-rules import 只属于明确的 migration/import path；保存后的 canonical artifact 使用当前 V2 schema。

## Revision / CAS

Workflow mutation 支持 semantic `artifactRevision` 与 optional `expectedRevision`：

- DSL/checkpoint/product editor 用 revision 做 stale-write CAS。
- revision 来自加载后的 semantic content，不依赖额外 revision sidecar。
- 直接文件系统修改会使旧 revision 失效。

`mutateBatch` 提供同 workflow 多 artifact 原子 mutation：

1. 先检查所有 CAS/inventory precondition。
2. 再执行写入。
3. 任一写入失败则恢复已触碰 artifact 与 prior manifest。

`.locks/` 和 reclaimed lock tombstone 属于 transaction implementation，不是用户 artifact。

## Workflow facade

公开 API 分成 `@rpa/workflow/artifact` 与 `@rpa/workflow/storage` 两条 facade；`Workflow` aggregate 由 `storage` 暴露，artifact/codec/revision 由 `artifact` 暴露。核心对象保持窄接口：

```ts
workflow.save(value, options?)
workflow.get(name, {kind})
workflow.list({kind})
workflow.delete(name, {kind}, options?)
workflow.mutateBatch?(mutations, options?)
```

调用方不能传 filesystem path 或 runtime object 绕过 codec。

## 禁止事项

- 不恢复 `steps/<name>/`、`dsl/<name>.dsl` 等旧主路径。
- 不把 `workflow.yaml.catalog` 当 artifact existence authority。
- 不让 Snapshot/Script 低层 package 直接读取 workflow filesystem。
- 不在 runtime effect 执行期间重新读取可变 artifact 文件。
- 不把 runtime-only Page/Locator/session object 写入 workflow artifact。
