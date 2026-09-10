# `@rpa/harness` Agent runtime substrate

## 定位

`@rpa/harness` 是 Agent/model/debug/conversation/interaction 的运行时编排 substrate。它消费 executor 暴露的 Automation runtime，但不重新实现浏览器执行器；Product、HTTP/control 与 Workspace-level composition 已上移到 `@rpa/service`。

主要直接依赖：

```text
executor   runner   script   snapshot   shared   workflow
    \        |        |         |         |        /
                      harness
```

`app/agent` 是最终 composition root，harness 仍然应该保持可被独立 typecheck/test 的 package。


Harness 内部同样保持 DAG，而不是靠拆 package 规避循环。当前物理层次直接表达依赖方向：`world / knowledge -> agent -> execution -> session`，`public/` 只是稳定 facade。`world/contracts.ts` 拥有 observed World revision；`agent/trace/contracts.ts` 拥有 Agent trace model 与 tool lifecycle activity；`execution/runtime/activity_contracts.ts` 在其上组合 assistant/browser activity。Retained Debug execution 位于 `execution/debug/`，自己拥有 pause/savepoint 与 JSON-safe execution image；`execution/continuation/` 只做跨进程 rehydrate/workspace envelope，`execution/debug/agent/runner.ts` 则是用通用 ReAct runner 驱动 Debug 的上层 adapter。

## 内部层次

```text
world/          WorldView pin/describe/diff；最低层 observed-world contract
knowledge/      library / guidance / Agent discovery seam
agent/          model / conversation / loop / tools / trace / governance / interaction
execution/      runtime / Program / ReAct / debug / continuation / evaluation / report
session/        durable Agent Session lifecycle
public/         对外稳定 facade，不承载实现 ownership
```

顶层依赖只允许：`agent -> world`、`execution -> agent|knowledge|world`、`session -> agent|execution`。`world` 与 `knowledge` 不反向依赖更高层；`agent` 不依赖 Execution/Session；Execution 不依赖 Session。这条关系由 repo-contract 直接检查。

## Agent execution

`execution/` 提供两条 runner：

```text
program-first    默认产品路线
react-baseline   对照/评估路线
```

`createAgentExecutionRouter` 根据 `AgentExecutionMode` 选择 runner。两者共享 model runtime、conversation store、tool infrastructure，但执行语义不同。

Execution 内部进一步保持一层明确 DAG：`runtime` 是共享 contract/router/activity/input substrate；`react` 只依赖 runtime；`debug` 可依赖 react/runtime；`program` 可依赖 debug/react/runtime；`continuation` 只建立在 debug 上；`evaluation` 与 `report` 只消费 runtime contract。`execution/` 根目录不再平铺实现文件。

Evaluation 也不再在根目录平铺实现：`core/` 持有 contracts/seed/world，`scenario/` 和 `run/` 只依赖 core，`report/` 建立在 run 上，`corpus/` 组合 scenario/run/report，`faults/` 再叠加故障世界与 corpus，`analysis/` 位于最上层。Evaluation 根目录保持为空实现层，public facade 继续稳定映射这些内部 owner。

Debug 内部也不再只是文件级无环：`effects/program/query` 是叶子语义，`transaction/history/provenance` 在其上组合，`contracts/` 汇总 retained execution 协议；`patching/` 组合 Program + History + Contracts 并持有 statement/program patch 决策；`recovery/` 与 `runtime/` 单向建立在这些较低层能力上；`tools/` 持有 Agent-facing tool protocol，`agent/` 作为最上层 ReAct adapter。`recovery -> runtime` 被禁止；`execution/debug/` 根目录不允许平铺实现文件。这张子域 DAG 同样由 repo-contract 固化。

Agent runtime 自身也保持小而明确的 DAG：`trace -> tools`、`governance -> trace`、`loop -> conversation|model`；Interaction 独立拥有 HITL state/repository/service。Session 则刻意保持为一个约 1.7K LOC 的 lifecycle domain：Manager 只编排 activity / continuation / interaction / store，不因为文件数量继续人为增加目录层级。

Agent tools 不依赖 MCP transport package。`agent/tools/adapter.ts` 只接受 Harness-owned `AgentToolSpec` / `AgentToolHandler` port，并施加 Agent tool policy、Pi adapter 与 model-visible result budget；`@rpa/service/binding` 同时依赖 Harness 与 MCP，在 composition boundary 读取 MCP catalog/handlers 后注入该 port。这样 MCP 仍拥有自己的 schema/catalog/handler/server，但 Agent substrate 不认识 `WorkspaceMcpToolDeps` 或 MCP handler 类型。

Public surface 不再把运行时、Knowledge 与 Evaluation 混成一个 facade：`@rpa/harness/execution` 只暴露运行时/Program/ReAct contract，`@rpa/harness/knowledge` 暴露 `knowledge/discovery` 的 Agent asset discovery seam，`@rpa/harness/evaluation` 暴露 `execution/evaluation` 的 benchmark/corpus/fault/analysis API。consumer 不通过 execution facade 偶然获得 Knowledge/Evaluation API。

Program-first 内部继续分层：`program/runner.ts` 只做 Program/Knowledge/Save/Recovery 工具装配与执行路线选择；`program/control_loop.ts` 持有同一 Pi AgentSession 的 retained control loop（trace、governance、context budget、steer/follow-up/control re-entry）；`program/continuation.ts` 把 retained Program pause 映射成 lazy `AgentRunContinuation`（export/resume/conflict）；`program/interaction_tool.ts` 单独拥有模型可见的 typed interaction request schema/tool；共享 prompt 位于 `program/prompts.ts`。Runner composition 不直接持有 Pi AgentSession lifecycle 或 Program continuation semantics。

详见 `Runtime/AgentExecution.md`。

## Session domain

Durable Agent Session lifecycle 属于 Harness 内部一级 domain：`packages/agent/harness/src/session/`。它包含 lifecycle、activity relay、HITL coordinator、continuation restore 与 storage/store；这些职责已经在 Session domain 内部分离，但不足以形成独立 package。`SessionState` 的 terminal 语义也由这里唯一拥有：`paused` 是 settled/retained 但非 terminal，Service 只能消费 `isTerminalSessionState()`，不能再定义第二套 terminal set。

对外只有一个精确 facade：`@rpa/harness/session`。Service/Workbench 只消费该 facade，不重新导出 Session lifecycle。详见 `Runtime/AgentSession.md`。

## Backend Workbench boundary

Backend Workbench 已独立为 `@rpa/workbench`。Harness 只提供 conversation/execution/model/debug/interaction 等向下 runtime contracts；它不反向 import Workbench。

## Retained debugger

`execution/debug/` 构建在 executor 的 DSL debug port 上，提供：

- pause at statement/effect/barrier/failure；
- effect journal；
- WorldView lineage；
- savepoint/rollback；
- physical compensation；
- rewind；
- patch/unpatch；
- value provenance/recompute；
- human-taught recovery；
- continuation image。

Retained recovery 的 probe/risk 判定位于 `execution/debug/recovery/retained_policy.ts`，checkpoint selection、attempt state、approval barrier 与 recovery body 驱动由 `execution/debug/recovery/retained_orchestrator.ts` 持有；statement/program patch 的 compile、target/history 判定、durable patch 约束与 rewind-required 规划归 `execution/debug/patching/`；rewind 的 frame eligibility、candidate/history plan 与 next-statement resume 规则位于 `execution/debug/runtime/rewind_policy.ts`；rollback 的 effect filtering、compensation 与 residual diff 位于 `execution/debug/transaction/rollback.ts`。Agent-facing retained debugger tools 统一归 `execution/debug/tools/retained/`，内部按 read / mutation / control / pause-state 分组；`execution/debug/runtime/` 不再拥有 tool registry。`execution/debug/runtime/dsl_session.ts` 只保留必须共享 live execution mutable state 的 continuation、savepoint capture、abort/replay、barrier 与 active World 刷新。

详见 `Runtime/Debugger.md`。

## Product projection

`@rpa/service/product` 与 `@rpa/workbench` presentation 坚持一个原则：**产品 UI 不直接消费 raw Agent/runtime 对象**。

内部 id、selector、tool args、credential、raw JSON result 必须在进入产品 projection 前被裁剪/脱敏。

## Workspace composition boundary

单 Workspace 的 Agent binding/composition 已移动到 `@rpa/service/binding`。Harness 只提供 execution/model/library/conversation/debug/interaction 等低层 runtime facade，不再持有 `WorkspaceAgentFactory`。

这保证依赖方向保持 `service -> harness`，并为 backend Workbench 下一步独立成 `@rpa/workbench` 消除反向 package 边。

## 未来拆包

Session 保持 Harness 内部 domain。Harness 后续不再把单层目录机械升格 package；只有形成多个稳定子域、独立大功能边界后才考虑拆包。

## 关键不变量

1. harness 不 import Playwright，也不持有 Page/Locator；浏览器物理执行只能通过 Workspace/Executor capability。
2. visible transcript/product state 不是 model context source of truth。
3. Session、Chat、Run 是三个不同生命周期对象。
4. HITL 用 typed interaction，不用自由文本 prompt 模拟协议。
5. debug/rollback 必须验证 World lineage，不能逻辑上“假装回滚”。
6. secrets/raw tool payload 在产品 projection 前裁剪。
7. `@rpa/service/binding` factory 负责 wiring，Harness 不反向持有 composition root。
8. backend Workbench Entity service 位于 `@rpa/workbench`；Harness 不保存它的 document/entity state。

## 相关文档

- `Runtime/AgentExecution.md`
- `Runtime/AgentSession.md`
- `Runtime/Debugger.md`
- `Runtime/Workbench.md`
- `Runtime/ProductProjection.md`

## 详细运行时文档

- `docs/Runtime/AgentExecution.md`
- `docs/Runtime/AgentSession.md`
- `docs/Runtime/Conversation.md`
- `docs/Runtime/ModelRuntime.md`
- `docs/Runtime/Governance.md`
- `docs/Runtime/AgentObservability.md`
- `docs/Runtime/Debugger.md`
- `docs/Runtime/WorldView.md`
- `docs/Runtime/Continuation.md`
- `docs/Runtime/Interaction.md`
- `docs/Runtime/KnowledgeAndLibrary.md`
- `docs/Runtime/Workbench.md`
- `docs/Runtime/ProductProjection.md`
- `docs/Architecture/WorkspaceComposition.md`
