# 文档总览

## 文档状态

`docs/` 描述当前 `main` 的产品契约、运行时和架构。当前文档必须与 `app/` + `packages/` 的真实 ownership 一致；历史实现、已完成计划与阶段 handoff 统一放入 `Archive/`，不作为当前契约。

## 权威顺序

1. `Contract/*`：协议、artifact 与对外契约
2. `Runtime/*`：运行时行为、不变量与失败边界
3. `Architecture/*`：package ownership、依赖方向、产品与集成链路
4. `Development/*`：开发、测试、baseline 与仓库治理
5. `Archive/*`：历史材料，仅用于追溯

若不同层级文档冲突，以上顺序优先；最终仍以当前代码和 repo-contract 测试为准。

## 当前目录

### Guide

- `Guide/QuickStart.md`：产品快速上手、首次 30 秒模型配置、Excel 批量填表、Agent/Annotator/Script 图文演示手册与数据目录说明。

### Contract

- `Contract/ArtifactContract.md`：Workflow artifact / revision / persistence contract。
- `Contract/ActionProtocol.md`：Extension/Agent Action envelope、routing 与 reply/event。
- `Contract/StepProtocol.md`：Executor Step ABI。
- `Contract/TraceProtocol.md`：原子 Trace event / sink / error boundary。
- `Contract/MCPProtocol.md`：MCP HTTP/tool contract。
- `Contract/ControlRPCProtocol.md`：本地 Control RPC transport。
- `Contract/ControlEvalProtocol.md`：开发态 JS eval contract。
- `Contract/AgentServiceProtocol.md`：Workspace Agent HTTP service / Session / compatibility Product routes。
- `Contract/WorkbenchProtocol.md`：Chat / Build / Program / Resource / Entity / Run Product command contract。

### Runtime

- `Runtime/Workflow.md`：Workflow artifact、CAS、filesystem transaction。
- `Runtime/WorkspaceAndTab.md`：Workspace aggregate、tab binding、execution ownership。
- `Runtime/BrowserSession.md`：Workspace BrowserSession / Extension readiness / CDP lifecycle。
- `Runtime/Runner.md`：Step queue、ResultPipe、signals、Task runner、recovery。
- `Runtime/Recording.md`：Recording capture/normalize/enrichment。
- `Runtime/Replay.md`：Replay 与 recorded/runtime tab mapping。
- `Runtime/Dsl.md`：DSL 语法、link/normalize/validate/run。
- `Runtime/Checkpoint.md`：Procedure/Recovery 与 Task checkpoint 两个 domain。
- `Runtime/Debugger.md`：retained debugger、transaction、rollback/rewind/patch/recovery。
- `Runtime/WorldView.md`：pinned PageSession world revision / diff。
- `Runtime/Continuation.md`：版本化 Program/Workspace continuation image 与 rehydrate。
- `Runtime/Snapshot.md`：Snapshot V2 PageSession/projection/runtime integration。
- `Runtime/TargetResolve.md`：canonical locator 与 target execution。
- `Runtime/EntityRules.md`：Entity Rules / QueryPlan / SemanticBindings runtime。
- `Runtime/Annotator.md`：Canvas Page Knowledge editor、pick/check/save/CAS。
- `Runtime/AgentExecution.md`：Program-first、ReAct baseline、Pi model/tool loop。
- `Runtime/Conversation.md`：native Pi conversation tree、turn boundary 与 branch。
- `Runtime/ModelRuntime.md`：model binding、Thinking level 与安全设置持久化。
- `Runtime/Governance.md`：Agent turn/tool/effect/deadline 与 irreversible policy。
- `Runtime/AgentObservability.md`：Agent trace、context/tool result budget、provider cache/token usage、run report。
- `Runtime/AgentSession.md`：SessionManager、pause/resume/HITL/continuation/persistence。
- `Runtime/Interaction.md`：typed HITL state machine 与 revision CAS。
- `Runtime/KnowledgeAndLibrary.md`：Library metadata/dependency/health 与 Agent catalog/inspect。
- `Runtime/Workbench.md`：persistent Chat、Program/Resource documents、AutomationRun、Entity/Facade。
- `Runtime/ProductProjection.md`：semantic BrowserAction、sanitization 与 Task compatibility projection。
- `Runtime/SecurityAndCredentials.md`：SecretRef/CredentialRef、redaction、authz。
- `Runtime/Config.md`：运行配置。
- `Runtime/Logging.md`：日志类型、level 与 JSONL sink。

### Architecture

- `Architecture/Overview.md`：总体系统视图。
- `Architecture/Packages.md`：package DAG、facade 与拆包约束。
- `Architecture/Packages/Shared.md`
- `Architecture/Packages/Control.md`
- `Architecture/Packages/Script.md`
- `Architecture/Packages/Snapshot.md`
- `Architecture/Packages/Workflow.md`
- `Architecture/Packages/Executor.md`
- `Architecture/Packages/Runner.md`
- `Architecture/Packages/Authoring.md`
- `Architecture/Packages/MCP.md`
- `Architecture/Packages/Workspace.md`
- `Architecture/Packages/Harness.md`
- `Architecture/Packages/Workbench.md
- `Architecture/Packages/ExWorkbench.md`
- `Architecture/RuntimeArchitecture.md`：Agent/Executor/Extension runtime topology。
- `Architecture/Launcher.md`：dev/product process supervisor、instance lock 与 child process lifecycle。
- `Architecture/WorkspaceComposition.md`：workspace Agent/Workbench composition root。
- `Architecture/WorkflowLifecycle.md`：Workflow/Workspace lifecycle。
- `Architecture/Extension.md`：Extension app 总体边界。
- `Architecture/ExtensionBackground.md`：Chrome service worker / binding lifecycle。
- `Architecture/ContentRuntime.md`：content host、Workbench mount、Teach/Annotate bridge。
- `Architecture/WorkbenchFrontend.md`：document shell、CodeMirror/Tree-sitter、Chat/Run/Resource UI。
- `Architecture/ExtensionStartPage.md`：单扩展 New Tab control surface。
- `Architecture/MCPIntegration.md`：MCP composition 与 runtime integration。
- `Architecture/AutomationModel.md`：Automation / Procedure / Recovery / Page Knowledge / Step 层级。
- `Architecture/AgentProductInteraction.md`：Workbench 产品交互语义。
- `Architecture/AgentProductUI.md`：最终 UI/UX specification。
- `Architecture/ProductDeliverySpec.md`：Browser Automation IDE 产品交付收口规范与验收不变量。
- `Architecture/WorkbenchInfrastructure.md`：当前 Workbench 基础设施审计与剩余缺口。

### Development

- `Development/DevelopmentGuide.md`：仓库开发入口。
- `Development/Running.md`：运行/启动方式。
- `Development/TestGuide.md`：测试套件与选择。
- `Development/TestGovernance.md`：门禁纪律。
- `Development/AgentTestsLayout.md`：Agent 测试目录 ownership。
- `Development/AgentEvaluation.md`：Program-first / ReAct eval、fault corpus 与 metrics。
- `Development/DocumentationCoverage.md`：源码 subsystem -> 文档 owner 覆盖 contract。
- `Development/WorkbenchUIReview.md`：Workbench 面板 UX 与 UI 代码可维护性审查意见（静态审查，含修复优先级）。
- `Development/baselines/*.json`：仍被 Snapshot 性能/回放测试读取的机器 baseline。

## 历史材料

- `Archive/SnapshotV2/`：Snapshot V2 分阶段实施计划、handoff 与 parity audit。
- `Archive/*.old.md`：被当前架构取代的旧设计、旧治理文档和历史 roadmap。

历史文档中的旧源码路径按历史事实保留，不用于定位当前实现。

## 使用建议

- 查 package owner / dependency DAG：先读 `Architecture/Packages.md`。
- 定义 artifact：先读 `Contract/ArtifactContract.md`，再读 `Runtime/Workflow.md`。
- 接 UI / Extension Action：先读 `Contract/ActionProtocol.md`，再读 `Runtime/WorkspaceAndTab.md` 与 `Architecture/Extension.md`。
- 推进 Automation Workbench：先读 `Architecture/AgentProductInteraction.md` 与 `Architecture/AgentProductUI.md`，再用 `Architecture/WorkbenchInfrastructure.md` 核查后端能力。
- 查浏览器执行模型：读 `Architecture/AutomationModel.md`、`Contract/StepProtocol.md` 与 `Runtime/Snapshot.md`。
- 排障：优先看 `Runtime/Logging.md`、`Runtime/Snapshot.md`、`Contract/TraceProtocol.md`。
