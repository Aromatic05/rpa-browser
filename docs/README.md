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

### Contract

- `Contract/ArtifactContract.md`
- `Contract/ActionProtocol.md`
- `Contract/StepProtocol.md`
- `Contract/TraceProtocol.md`
- `Contract/MCPProtocol.md`
- `Contract/ControlRPCProtocol.md`
- `Contract/ControlEvalProtocol.md`

### Runtime

- `Runtime/Workflow.md`
- `Runtime/WorkspaceAndTab.md`
- `Runtime/Recording.md`
- `Runtime/Replay.md`
- `Runtime/Dsl.md`
- `Runtime/Checkpoint.md`
- `Runtime/Snapshot.md`
- `Runtime/EntityRules.md`
- `Runtime/TargetResolve.md`
- `Runtime/Config.md`
- `Runtime/Logging.md`

### Architecture

- `Architecture/Overview.md`
- `Architecture/Packages.md`
- `Architecture/WorkflowLifecycle.md`
- `Architecture/RuntimeArchitecture.md`
- `Architecture/Extension.md`
- `Architecture/ExtensionStartPage.md`
- `Architecture/MCPIntegration.md`
- `Architecture/AutomationModel.md`
- `Architecture/AgentProductInteraction.md`
- `Architecture/AgentProductUI.md`
- `Architecture/WorkbenchInfrastructure.md`

### Development

- `Development/DevelopmentGuide.md`
- `Development/Running.md`
- `Development/TestGuide.md`
- `Development/TestGovernance.md`
- `Development/AgentTestsLayout.md`
- `Development/baselines/*.json`：仍被 Snapshot 性能/回放测试读取的机器 baseline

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
