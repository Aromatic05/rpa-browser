# `@rpa/harness` Agent runtime substrate

## 定位

`@rpa/harness` 是 Agent/model/debug/conversation/interaction 的运行时编排 substrate。它消费 executor 暴露的 Automation runtime，但不重新实现浏览器执行器；Product、HTTP/control 与 Workspace-level composition 已上移到 `@rpa/service`。

主要直接依赖：

```text
executor   mcp   runner   script   snapshot   shared   workflow
    \       |      |        |         |         |        /
                         harness
```

`app/agent` 是最终 composition root，harness 仍然应该保持可被独立 typecheck/test 的 package。


Harness 内部同样保持 DAG，而不是靠拆 package 规避循环。纯协议放在具体实现之下：`worldview/contracts.ts` 拥有 observed World revision；`trace/contracts.ts` 拥有 Agent trace model 与 tool lifecycle activity；`execution/activity_contracts.ts` 在其上组合 assistant/browser activity，Trace 不反向 import Execution/Report。Retained Debug execution 自己拥有 pause/savepoint 与 JSON-safe execution image（`debug/execution/state.ts`、`image_contracts.ts`、`image.ts`）；`continuation/` 只做跨进程 rehydrate/workspace envelope，`execution/debug_agent_runner.ts` 则是用通用 Agent runner 驱动 Debug 的上层 adapter。因此 Debug core 不反向依赖 Continuation 或 Agent Execution。

## 一级子系统

```text
execution/      Program-first / ReAct runner、Debug Agent adapter；内部实现含 knowledge/evaluation
interaction/    typed HITL event-sourced state machine
debug/          retained DSL debugger、transaction、recovery、provenance、durable execution image
continuation/   durable rehydrate orchestration、Workspace continuation envelope
conversation/   native model conversation persistence
model/          model runtime + setup/settings
loop/           Pi AgentSession adapter
tools/          Agent browser tools + context accounting
library/        user-facing Automation resource summaries
worldview/      WorldView pin/describe/diff abstraction
governance/     tool/effect budgets、approval policy、workspace activity reservation
report/trace/   durable sanitized observability
guidance/       guidance catalog
```

## Agent execution

`execution/` 提供两条 runner：

```text
program-first    默认产品路线
react-baseline   对照/评估路线
```

`createAgentExecutionRouter` 根据 `AgentExecutionMode` 选择 runner。两者共享 model runtime、conversation store、tool infrastructure，但执行语义不同。

Public surface 不再把运行时、Knowledge 与 Eval 混成一个 facade：`@rpa/harness/execution` 只暴露运行时/Program/ReAct contract，`@rpa/harness/knowledge` 暴露 Agent asset discovery seam，`@rpa/harness/evaluation` 暴露 benchmark/corpus/fault/analysis API。内部实现目前仍位于 `execution/knowledge` 与 `execution/eval`，但 consumer 不通过 execution facade 偶然获得它们。

Program-first 内部继续分层：`program/runner.ts` 只做 Program/Knowledge/Save/Recovery 工具装配与执行路线选择；`program/control_loop.ts` 持有同一 Pi AgentSession 的 retained control loop（trace、governance、context budget、steer/follow-up/control re-entry）；`program/continuation.ts` 把 retained Program pause 映射成 lazy `AgentRunContinuation`（export/resume/conflict）；`program/interaction_tool.ts` 单独拥有模型可见的 typed interaction request schema/tool；共享 prompt 位于 `program/prompts.ts`。Runner composition 不直接持有 Pi AgentSession lifecycle 或 Program continuation semantics。

详见 `Runtime/AgentExecution.md`。

## Session boundary

Durable Agent Session lifecycle 已独立到 `@rpa/session`。Harness 只提供 Session 所消费的 execution/governance/interaction/report contracts，不反向 import Session。

```text
@rpa/session/runtime  -> lifecycle/activity/HITL/continuation contracts
@rpa/session/storage  -> persistence/retention/store
```

详见 `docs/Architecture/Packages/Session.md` 与 `Runtime/AgentSession.md`。

## Backend Workbench boundary

Backend Workbench 已独立为 `@rpa/workbench`。Harness 只提供 conversation/execution/model/debug/interaction 等向下 runtime contracts；它不反向 import Workbench。

## Retained debugger

`debug/` 构建在 executor 的 DSL debug port 上，提供：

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

Retained recovery 的 probe/risk/selection adapter 位于 `debug/recovery/retained_policy.ts`；rewind 的 frame eligibility、candidate/history plan 与 next-statement resume 规则位于 `debug/execution/rewind_policy.ts`；rollback 的 effect filtering、compensation 与 residual diff 位于 `debug/transaction/rollback.ts`。`debug/execution/dsl_session.ts` 只保留必须共享 live execution mutable state 的 continuation、savepoint capture、abort/replay、barrier 与 active World 刷新。

详见 `Runtime/Debugger.md`。

## Product projection

`@rpa/service/product` 与 `@rpa/workbench` presentation 坚持一个原则：**产品 UI 不直接消费 raw Agent/runtime 对象**。

内部 id、selector、tool args、credential、raw JSON result 必须在进入产品 projection 前被裁剪/脱敏。

## Workspace composition boundary

单 Workspace 的 Agent binding/composition 已移动到 `@rpa/service/binding`。Harness 只提供 execution/model/library/conversation/debug/interaction 等低层 runtime facade，不再持有 `WorkspaceAgentFactory`。

这保证依赖方向保持 `service -> harness`，并为 backend Workbench 下一步独立成 `@rpa/workbench` 消除反向 package 边。

## 未来拆包

Session 已独立。Harness 剩余拆分不再按目录名称预设 package；下一步只审查 `execution/` 与 `debug/` 的职责聚合和真实依赖方向，证明单向 DAG 后再拆。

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
