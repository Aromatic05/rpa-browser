# Documentation Coverage

## 目标

本文不是目录索引，而是**源码 -> 文档 owner** 的覆盖表。它用于回答：当前生产代码的每个主要 subsystem 由哪份文档负责解释。

覆盖规则：

1. 每个 `packages/{core,agent,extension}/*` 与 `app/*` 都必须有 package/app 级架构文档。
2. `packages/{core,agent,extension}/*/src/*`、`app/*/src/*` 下生产代码达到 **400 LOC** 的一级 subsystem 必须出现在本表。
3. LOC 只统计 `.ts/.tsx/.vue`，排除 `__tests__`、`*.test.ts`、`*.spec.ts`。
4. 一个 subsystem 可以由多份文档共同负责，例如结构架构 + runtime contract。
5. `docs/Archive/` 不算当前 owner。
6. `ProductDeliverySpec.md` 是交付规划材料，不作为代码 coverage owner。

`repo-contract` 会动态重新计算一级 subsystem LOC，并验证所有达到门槛的目录都在此表、source path 存在、owner doc 存在。因此新增大模块而不补文档会直接失败。

## Package / App 级 owner

| Source | Owner docs | Responsibility |
| --- | --- | --- |
| `packages/core/shared` | `docs/Architecture/Packages/Shared.md` | 跨端 contract + Config、logging、security、storage 基础设施 |
| `packages/agent/control` | `docs/Architecture/Packages/Control.md` | Workspace 管理面、Action dispatch、Control RPC |
| `packages/core/script` | `docs/Architecture/Packages/Script.md` | DSL、QueryPlan、SemanticBindings、Entity Rules control、Compute/Effect semantics |
| `packages/core/snapshot` | `docs/Architecture/Packages/Snapshot.md` | canonical observation / locator / component facts |
| `packages/core/workflow` | `docs/Architecture/Packages/Workflow.md`, `docs/Runtime/Workflow.md`, `docs/Contract/ArtifactContract.md` | Automation artifact/storage/CAS/transaction boundary |
| `packages/core/workflow/src/artifact` | `docs/Architecture/Packages/Workflow.md`, `docs/Contract/ArtifactContract.md` | 794 | pure artifact models、validation、revision、export/provider contracts |
| `packages/core/workflow/src/storage` | `docs/Architecture/Packages/Workflow.md`, `docs/Runtime/Workflow.md` | 1314 | codecs、Workflow aggregate、filesystem lifecycle、CAS/transaction |
| `packages/agent/executor` | `docs/Architecture/Packages/Executor.md` | DSL/Checkpoint/Rules/Snapshot-Session/execution substrate |
| `packages/agent/runner` | `docs/Architecture/Packages/Runner.md`, `docs/Runtime/Runner.md`, `docs/Contract/StepProtocol.md` | Step execution、TaskRun、PageSession behavior、Recovery/DSL adapter |
| `packages/agent/authoring` | `docs/Architecture/Packages/Authoring.md`, `docs/Runtime/Annotator.md`, `docs/Runtime/Recording.md` | human authoring：Annotator、Entity/Page Knowledge control、Recording/Replay/checkpoint teaching |
| `packages/agent/mcp` | `docs/Architecture/Packages/MCP.md`, `docs/Contract/MCPProtocol.md`, `docs/Architecture/MCPIntegration.md` | MCP schema/catalog/server/workspace tool runtime |
| `packages/agent/workspace` | `docs/Architecture/Packages/Workspace.md`, `docs/Runtime/BrowserSession.md` | 单 Workspace aggregate、browser、tabs、router |
| `packages/agent/harness` | `docs/Architecture/Packages/Harness.md`, `docs/Runtime/AgentSession.md` | Agent execution/debug/conversation/interaction/session runtime substrate |
| `packages/agent/service` | `docs/Architecture/Packages/Service.md`, `docs/Architecture/WorkspaceComposition.md`, `docs/Contract/AgentServiceProtocol.md` | Product、Agent service transport 与 Workspace composition |
| `packages/agent/workbench` | `docs/Architecture/Packages/Workbench.md`, `docs/Runtime/Workbench.md`, `docs/Contract/WorkbenchProtocol.md` | backend Chat/Program/Resource/Run/Entity/Facade document runtime |
| `packages/extension/workbench` | `docs/Architecture/Packages/ExWorkbench.md`, `docs/Architecture/WorkbenchFrontend.md` | Extension Workbench frontend contracts/UI/shell/editor/pages |
| `app/agent` | `docs/Architecture/RuntimeArchitecture.md`, `docs/Architecture/WorkspaceComposition.md` | Agent/MCP composition root 与进程入口 |
| `app/extension` | `docs/Architecture/Extension.md`, `docs/Architecture/WorkbenchFrontend.md`, `docs/Architecture/ContentRuntime.md` | Browser Extension surfaces/runtime |
| `app/launcher` | `docs/Architecture/Launcher.md`, `docs/Development/Running.md` | dev/product process supervisor 与 launcher process primitives |
| `app/agent/debug/snapshot-viewer` | `app/agent/debug/snapshot-viewer/README.md`, `docs/Runtime/Snapshot.md` | 独立 Snapshot V2 调试 viewer |
| `app/agent/tree-sitter-rpa-dsl` | `app/agent/tree-sitter-rpa-dsl/README.md`, `docs/Architecture/WorkbenchFrontend.md` | Automation DSL Tree-sitter grammar/WASM |

## 一级生产 subsystem coverage

> LOC 为 2026-09-06 本次审计时的规模快照，只用于帮助人判断文档深度；门禁使用当前源码动态重新计算，不依赖表中的数字。

| Source | Owner docs | Audit LOC | What the docs must explain |
| --- | --- | ---: | --- |
| `packages/extension/workbench/src/shell` | `docs/Architecture/Packages/ExWorkbench.md`, `docs/Architecture/WorkbenchFrontend.md` | 7760 | Document FSM、Composer、tabs、mount、projection/sanitize、persistent editor substrate |
| `packages/extension/workbench/src/ui` | `docs/Architecture/Packages/ExWorkbench.md`, `docs/Architecture/WorkbenchFrontend.md` | 3376 | DOM/UI primitives、styles、locale、menu、clipboard |
| `packages/extension/workbench/src/pages` | `docs/Architecture/Packages/ExWorkbench.md`, `docs/Architecture/WorkbenchFrontend.md` | 2855 | Chat/Run/Resource/Authoring/HITL renderers 与 tool presentation |
| `packages/extension/workbench/src/editor` | `docs/Architecture/Packages/ExWorkbench.md`, `docs/Architecture/WorkbenchFrontend.md` | 744 | Tree-sitter language service、browser loader、Script document view |
| `packages/extension/workbench/src/contracts` | `docs/Architecture/Packages/ExWorkbench.md`, `docs/Contract/WorkbenchProtocol.md` | 414 | Frontend Product/Language stable contracts |
| `packages/agent/runner/src/steps` | `docs/Architecture/Packages/Runner.md`, `docs/Runtime/Runner.md`, `docs/Contract/StepProtocol.md` | 2155 | physical Step executors |
| `packages/agent/runner/src/session` | `docs/Architecture/Packages/Runner.md`, `docs/Runtime/Runner.md`, `docs/Runtime/Snapshot.md` | 1625 | PageSession refresh/query/entity/reveal/projection baseline |
| `packages/agent/runner/src/runtime` | `docs/Architecture/Packages/Runner.md`, `docs/Runtime/Runner.md`, `docs/Contract/StepProtocol.md` | 402 | RunSteps contracts、Workspace/page binding、queue/result/signal 与 scope substrate |
| `packages/agent/runner/src/task` | `docs/Architecture/Packages/Runner.md`, `docs/Runtime/Runner.md` | 1959 | TaskRun control/state/persistence、runSteps orchestration 与 execution closure |
| `packages/agent/runner/src/recovery` | `docs/Architecture/Packages/Runner.md`, `docs/Runtime/Checkpoint.md`, `docs/Runtime/Runner.md` | 569 | FailedCtx/PageSession/DSL-body adapters for shared recovery service |
| `packages/agent/authoring/src/annotator` | `docs/Architecture/Packages/Authoring.md`, `docs/Runtime/Annotator.md` | 2667 | Action controller、draft evaluation、canonical materialization、legacy adapter |
| `packages/agent/authoring/src/recording` | `docs/Architecture/Packages/Authoring.md`, `docs/Runtime/Recording.md`, `docs/Runtime/Replay.md` | 7483 | human demonstration recording、Replay、checkpoint teaching 与 capture pipeline |
| `packages/agent/authoring/src/recording/pipeline` | `docs/Architecture/Packages/Authoring.md`, `docs/Runtime/Recording.md` | 1918 | raw event -> Step、pending/order/manifest/snapshot pipeline |
| `packages/agent/authoring/src/recording/capture` | `docs/Architecture/Packages/Authoring.md`, `docs/Runtime/Recording.md` | 1208 | page payload、Playwright binding、capture lifecycle、record.event ingress |
| `packages/agent/authoring/src/recording/replay` | `docs/Architecture/Packages/Authoring.md`, `docs/Runtime/Replay.md` | 886 | tab mapping、Replay control/runtime、progress/failure projection |
| `packages/agent/authoring/src/recording/checkpoint` | `docs/Architecture/Packages/Authoring.md`, `docs/Runtime/Recording.md`, `docs/Runtime/Checkpoint.md` | 878 | Procedure/Recovery recording、DSL compiler、checkpoint build/save |
| `packages/agent/authoring/src/recording/normalizer` | `docs/Architecture/Packages/Authoring.md`, `docs/Runtime/Recording.md` | 807 | raw interaction normalization、choice/select semantic coalescing |
| `packages/agent/authoring/src/recording/enhancement` | `docs/Architecture/Packages/Authoring.md`, `docs/Runtime/Recording.md`, `docs/Runtime/TargetResolve.md` | 792 | canonical snapshot/resolve sidecar enrichment |
| `app/extension/src/annotator` | `docs/Runtime/Annotator.md` | 9184 | Canvas state、pick/recognize/check/save、geometry/session draft |
| `packages/agent/harness/src/execution` | `docs/Runtime/AgentExecution.md`, `docs/Development/AgentEvaluation.md` | 7236 | Program-first/ReAct、Pi loop、knowledge、eval |
| `packages/agent/workbench/src/chat` | `docs/Architecture/Packages/Workbench.md`, `docs/Runtime/Workbench.md` | 2828 | persistent Chat、event log、branch、storage、tool presentation |
| `packages/agent/workbench/src/run` | `docs/Architecture/Packages/Workbench.md`, `docs/Runtime/Workbench.md` | 2722 | AutomationRun projection/runtime/event storage |
| `packages/agent/workbench/src/facade` | `docs/Architecture/Packages/Workbench.md`, `docs/Contract/WorkbenchProtocol.md` | 1313 | WorkbenchFacade composition 与 sanitized product surface |
| `packages/agent/workbench/src/resource` | `docs/Architecture/Packages/Workbench.md`, `docs/Runtime/Workbench.md` | 1176 | Resource documents、CAS、rename/refactor |
| `packages/agent/workbench/src/program` | `docs/Architecture/Packages/Workbench.md`, `docs/Runtime/Workbench.md` | 771 | Program document、draft、validation、CAS |
| `packages/agent/workbench/src/presentation` | `docs/Architecture/Packages/Workbench.md`, `docs/Runtime/ProductProjection.md` | 743 | semantic BrowserAction/value/entity projection |
| `app/extension/src/content` | `docs/Architecture/ContentRuntime.md` | 6232 | Workbench mount、authoring host、page bridges、compat surfaces |

| `packages/core/snapshot/src/components` | `docs/Architecture/Packages/Snapshot.md`, `docs/Runtime/Snapshot.md` | 5790 | Control/Form/Table component assembly 与 atomic actions |
| `packages/agent/harness/src/debug` | `docs/Runtime/Debugger.md` | 5790 | retained debugger、transaction、rollback、rewind、patch/recovery |
| `packages/core/snapshot/src/observation` | `docs/Architecture/Packages/Snapshot.md`, `docs/Runtime/Snapshot.md` | 4402 | capture、PageObservation、analysis、identity/replay |
| `packages/agent/executor/src/runtime` | `docs/Architecture/RuntimeArchitecture.md`, `docs/Runtime/WorkspaceAndTab.md`, `docs/Contract/TraceProtocol.md` | 3513 | Executor context、execution bindings、Trace tools、runtime ports |
| `packages/agent/executor/src/runtime/trace` | `docs/Contract/TraceProtocol.md`, `docs/Runtime/Logging.md` | 2555 | Page/Locator/A11y trace tools、hooks、sinks、redaction |
| `packages/agent/executor/src/dsl` | `docs/Runtime/Dsl.md`, `docs/Runtime/Debugger.md` | 3471 | link/emit/runtime/debug/checkpoint-body/credential integration；仅消费 StepExecutionPort |
| `packages/agent/executor/src/snapshot` | `docs/Runtime/Snapshot.md`, `docs/Runtime/Annotator.md` | 2607 | PageSession、projection、annotator projection、performance adapter |
| `packages/agent/executor/src/rules` | `docs/Runtime/EntityRules.md`, `docs/Architecture/AutomationModel.md` | 784 | Entity Rules provider、matching、page capture、presentation、step selection semantics |
| `packages/agent/harness/src/session` | `docs/Architecture/Packages/Harness.md`, `docs/Runtime/AgentSession.md` | 1722 | durable Agent Session lifecycle、activity relay、HITL coordinator、continuation restore/storage |
| `packages/agent/service/src/service` | `docs/Architecture/Packages/Service.md`, `docs/Runtime/AgentSession.md`, `docs/Contract/AgentServiceProtocol.md` | 1161 | Agent HTTP/control/security transport 与 Session composition |
| `packages/agent/service/src/product` | `docs/Architecture/Packages/Service.md`, `docs/Runtime/ProductProjection.md`, `docs/Contract/WorkbenchProtocol.md` | 2207 | Task compatibility projection、Product command/event/token |
| `packages/agent/executor/src/checkpoint` | `docs/Runtime/Checkpoint.md`, `docs/Architecture/AutomationModel.md` | 1695 | runtime snapshot、selection/recovery service、procedure execution、artifact control/provider adapter |
| `packages/core/script/src/dsl` | `docs/Architecture/Packages/Script.md`, `docs/Runtime/Dsl.md` | 1805 | AST/parser/source-map/normalize/validate/analysis |
| `app/extension/src/shared` | `docs/Contract/WorkbenchProtocol.md`, `docs/Contract/ActionProtocol.md` | 1620 | typed frontend transport/protocol/shared contracts |
| `packages/agent/mcp/src/schema` | `docs/Architecture/Packages/MCP.md`, `docs/Contract/MCPProtocol.md` | 1074 | MCP typed input schema / JSON schema authority |
| `packages/agent/mcp/src/tools` | `docs/Architecture/Packages/MCP.md`, `docs/Contract/MCPProtocol.md`, `docs/Architecture/MCPIntegration.md` | 991 | tool catalog、handler、registry 与 workspace execution adapter |
| `packages/agent/workspace/src/browser` | `docs/Runtime/BrowserSession.md`, `docs/Architecture/Packages/Workspace.md` | 1827 | BrowserSession、context/CDP/PageRegistry/reload lifecycle |
| `packages/agent/workspace/src/aggregate` | `docs/Architecture/Packages/Workspace.md`, `docs/Runtime/WorkspaceAndTab.md` | 828 | Workspace aggregate、tabs/router、executor context adapter、Agent binding 与 entity reveal |
| `app/extension/src/background` | `docs/Architecture/ExtensionBackground.md`, `docs/Runtime/WorkspaceAndTab.md` | 1229 | Chrome lifecycle、binding、message router |
| `packages/core/shared/src/security` | `docs/Runtime/SecurityAndCredentials.md`, `docs/Architecture/Packages/Shared.md` | 1217 | secret/credential/redaction/auth primitives |
| `packages/agent/harness/src/interaction` | `docs/Runtime/Interaction.md` | 1058 | typed HITL event state machine/revision CAS |
| `packages/agent/harness/src/library` | `docs/Runtime/KnowledgeAndLibrary.md`, `docs/Architecture/AutomationModel.md` | 1047 | asset metadata/dependency/health/capabilities |
| `app/extension/src/entry` | `docs/Architecture/Extension.md`, `docs/Architecture/ExtensionBackground.md` | 859 | content/SW entry composition |
| `packages/agent/service/src/binding` | `docs/Architecture/Packages/Service.md`, `docs/Architecture/WorkspaceComposition.md` | 842 | per-Workspace Agent/Workbench binding |
| `packages/core/shared/src/config` | `docs/Runtime/Config.md`, `docs/Architecture/Packages/Shared.md` | 792 | schema/default/load/validation |
| `packages/core/snapshot/src/indexes` | `docs/Architecture/Packages/Snapshot.md`, `docs/Runtime/TargetResolve.md` | 785 | relation/ownership/locator indexes |
| `app/agent/src/entrypoints` | `docs/Architecture/RuntimeArchitecture.md`, `docs/Development/Running.md` | 156 | thin process entrypoints |
| `app/agent/src/host` | `docs/Architecture/RuntimeArchitecture.md`, `docs/Development/Running.md` | 642 | Agent/MCP shared host composition、workspace factory、page/runtime lifecycle |
| `packages/agent/harness/src/tools` | `docs/Runtime/AgentExecution.md`, `docs/Runtime/AgentObservability.md` | 733 | Agent tool adapters、classification/context bounds |
| `packages/agent/harness/src/continuation` | `docs/Runtime/Continuation.md`, `docs/Runtime/Debugger.md` | 711 | ProgramExecutionImage export/parse/rehydrate |
| `packages/agent/harness/src/report` | `docs/Runtime/AgentObservability.md`, `docs/Runtime/ProductProjection.md` | 673 | durable/sanitized run report projection |
| `app/extension/src/actions` | `docs/Contract/ActionProtocol.md`, `docs/Architecture/ExtensionBackground.md` | 620 | Extension Action gateway/dispatcher/classifier |
| `packages/agent/executor/src/public` | `docs/Architecture/Packages/Executor.md`, `docs/Architecture/Packages.md` | 611 | explicit package facade surface |
| `packages/agent/harness/src/public` | `docs/Architecture/Packages/Harness.md`, `docs/Architecture/Packages.md` | 539 | explicit package facade surface |
| `packages/agent/control/src/control` | `docs/Contract/ControlRPCProtocol.md`, `docs/Architecture/Packages/Control.md` | 538 | local JSONL control transport |
| `packages/core/script/src/binding` | `docs/Architecture/Packages/Script.md`, `docs/Runtime/EntityRules.md` | 518 | SemanticLayer/Bindings build/merge |
| `packages/core/script/src/steps` | `docs/Architecture/Packages/Script.md`, `docs/Contract/StepProtocol.md` | 576 | Step/StepResolve protocol、persistence validation、result contract |
| `packages/agent/harness/src/model` | `docs/Runtime/ModelRuntime.md`, `docs/Runtime/Config.md` | 416 | model runtime/settings/setup |
| `packages/core/shared/src/action` | `docs/Contract/ActionProtocol.md`, `docs/Architecture/Packages/Shared.md` | 400+ | Action envelope/catalog/classification/result contract |
| `packages/core/script/src/query` | `docs/Architecture/Packages/Script.md`, `docs/Runtime/Dsl.md`, `docs/Runtime/EntityRules.md` | 1600+ | Browser Query IR + Entity Rules QueryPlan compiler/executor |

## 小模块的覆盖原则

低于 400 LOC 的目录不要求独立表项，但仍由 package 文档负责。例如：

- shared `logging/` -> `Runtime/Logging.md`；
- harness `governance/` -> `Runtime/Governance.md`；
- harness `conversation/` -> `Runtime/Conversation.md`；
- harness `worldview/` -> `Runtime/WorldView.md`；
- snapshot 小型 public/replay helper -> `Architecture/Packages/Snapshot.md`。

如果小模块成长到门槛以上，repo-contract 会要求显式加入本表。

## 文档深度标准

“有 owner 文档”不等于只写目录名。对达到门槛的 subsystem，owner 文档至少应覆盖适用项：

- responsibility / 非责任；
- public API / transport；
- 核心数据模型；
- 状态机；
- 调用链；
- persistence / revision / cache；
- concurrency / ownership；
- failure semantics；
- security/sanitization；
- tests / verification；
- 与相邻 package 的依赖方向。

缺失这些内容时，即使 coverage gate 形式通过，也应视为文档债务。
