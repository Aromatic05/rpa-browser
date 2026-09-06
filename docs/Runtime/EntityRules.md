# Entity Rules V2 运行时

## 概述

Entity Rules V2 把页面业务语义描述为 QueryPlan 和 SemanticBindings。QueryPlan、binding 与 step-level control 归 `@rpa/script/query`、`@rpa/script/binding`、`@rpa/script/entity`；跨端 Annotator/Entity presentation contract 归 `@rpa/shared`；artifact persistence、PageSession/runtime integration 和 DSL linker adapter 归 `@rpa/executor`。规则只消费 `@rpa/snapshot` 的 canonical observation、FormComponent、TableComponent 或明确的 generic node domain，不运行独立 DOM 识别器。

## Artifact

一个 profile 位于：

```text
workflows/<workflow>/entity_rules/<profile>/
  page.yaml       # optional
  match.yaml
  annotation.yaml
```

`page.yaml` 描述页面适用条件：

```yaml
kind: table
urlPattern: /orders$
```

`match.yaml`：

```yaml
version: 2
rules: []
```

`annotation.yaml`：

```yaml
version: 2
bindings: []
```

发布保存只接受 V2。读取时允许导入合法 V1 artifact，但导入失败必须可诊断，不能静默改写原文件。

`entity_rules.save` 在持久化前会把候选 artifact 编译成 QueryPlan。保存阶段与实际 matcher 共用同一 profile-domain 推导；unsupported match key、非法参数等不可执行规则直接返回 `ERR_BAD_ARGS`，不会留下一个“保存成功但首次执行必失败”的 profile。

通用 authoring API 使用 artifact revision：`entity_rules.get/save` 返回 `artifactRevision`，`entity_rules.save/delete` 可带 `expectedRevision`。比较与写入发生在同一个 workflow mutation lock 内；协作式 editor/AI 应使用 `get -> edit -> save(expectedRevision)`，遇到 `ERR_CONFLICT` 后重新读取。

## 选择与执行

规则选择支持 explicit、auto、inherit 和 disabled。页面 URL 与 `page.kind` 共同限制 profile applicability。规则执行结果进入当前 PageSession，并由 RuntimeEntityView 提供：

- form fields/actions；
- table filters/module actions/rows/row actions/pagination；
- dialog/list/panel/toolbar/kv 的明确 node-domain 字段与操作。

成员 binding 必须按实际 component 或 node scope 隔离，不能只按 profileName 合并。

## Annotator

Annotator 的完整编辑器状态机见 `Runtime/Annotator.md`。这里仅定义 Entity Rules runtime 边界。

当前有两个显式 protocol discriminator：

- `projection-v1`：较早的 projection/draft API，可包含 apply-style flow；
- `canvas-v1`：当前 Workbench Page Knowledge Canvas，主要流程为 `open -> pick/recognize -> local CanvasDraft edit -> check -> save`。

两者都必须显式携带 `annotatorProtocol`，服务端不会根据 `url`、`canvasDraft`、`expectedRevision` 等普通字段猜版本。

`save` 才写入 Workflow artifact，并使用真实 `artifactRevision` 做 CAS；页面 capture revision 不能代替 artifact revision。Canvas local edit/undo/redo/session draft 都不改变 persisted Entity Rules。

会 capture、check、save 或改变 PageSession selection 的请求通过 workspace execution coordinator，不能与同一 workspace 的 DSL/task/playback/MCP mutation 并发。

## V1 导入

V1 的 `page.kind` 和 `urlPattern` 是独立的页面适用信息。导入器不得要求每个合法 V1 profile 都存在显式 `match.kind` 根规则；没有显式根规则时，应在 V2 中构造能保持页面 domain 的明确根规则，或返回可见迁移诊断。

## 排障

- profile 不显示：检查 workflow artifact discovery、artifact 读取错误和迁移 diagnostics；manifest catalog 不是 artifact existence authority。
- query 命中错误组件：检查 binding 的 componentIds/nodeIds 与 scope 隔离。
- 保存覆盖他人修改：检查 artifact revision 比较和原子写入。
- 规则可见但当前页不生效：检查 `page.kind`、`urlPattern` 和当前 PageSession URL。
