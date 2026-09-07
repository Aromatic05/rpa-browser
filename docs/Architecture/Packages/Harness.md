# `@rpa/harness` Agent 与 Workbench 编排层

## 定位

`@rpa/harness` 是 Agent/model/debug/product/workbench 的高层编排包。它消费 executor 暴露的 Automation runtime，但不重新实现浏览器执行器。

主要直接依赖：

```text
executor   mcp   runner   script   snapshot   shared   workflow   workspace
    \       |      |        |         |         |        /
                         harness
```

`app/agent` 是最终 composition root，harness 仍然应该保持可被独立 typecheck/test 的 package。


Harness 内部同样保持 DAG，而不是靠拆 package 规避循环。纯协议放在具体实现之下：`worldview/contracts.ts` 拥有 observed World revision；`trace/contracts.ts` 拥有 Agent trace model 与 tool lifecycle activity；`execution/activity_contracts.ts` 在其上组合 assistant/browser activity，Trace 不反向 import Execution/Report。Retained Debug execution 自己拥有 pause/savepoint 与 JSON-safe execution image（`debug/execution/state.ts`、`image_contracts.ts`、`image.ts`）；`continuation/` 只做跨进程 rehydrate/workspace envelope，`execution/debug_agent_runner.ts` 则是用通用 Agent runner 驱动 Debug 的上层 adapter。因此 Debug core 不反向依赖 Continuation 或 Agent Execution。

## 一级子系统

```text
execution/      Program-first / ReAct runner、Debug Agent adapter、knowledge、evaluation
session/        durable Agent run/session lifecycle、storage、interaction binding
service/        Workspace Agent service、HTTP、Session composition
workbench/      Chat/Program/Resource/Run/Entity/Facade
product/        legacy/current task product projection、event log
interaction/    typed HITL event-sourced state machine
debug/          retained DSL debugger、transaction、recovery、provenance、durable execution image
continuation/   durable rehydrate orchestration、Workspace continuation envelope
conversation/   native model conversation persistence
model/          model runtime + setup/settings
loop/           Pi AgentSession adapter
tools/          Agent browser tools + context accounting
workspace/      workspace-specific composition adapters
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

Program-first 内部继续分层：`program/runner.ts` 只做 Program/Knowledge/Save/Recovery 工具装配与执行路线选择；`program/control_loop.ts` 持有同一 Pi AgentSession 的 retained control loop（trace、governance、context budget、steer/follow-up/control re-entry）；`program/interaction_tool.ts` 单独拥有模型可见的 typed interaction request schema/tool；共享 prompt 位于 `program/prompts.ts`。Runner composition 不直接持有 Pi AgentSession lifecycle。

详见 `Runtime/AgentExecution.md`。

## Session service

`session/` 把一次 Agent execution 变成持久 Session；`service/` 只负责把它组合到 Workspace service/HTTP transport：

```text
running
 -> paused
 -> completed | failed | cancelled | interrupted
```

SessionManager 还拥有：

- pause/resume/cancel；
- activity reservation；
- report；
- Session metadata/report persistence/retention；
- live Pi steer/followUp/abort。

流式 activity 的 text/thinking delta 合并、flush timer 与 listener fan-out 由 `session/activity.ts` 单独持有；SessionManager 只把 runner activity 转发给 relay，并在 run settle 时保持原有的 assistant-output flush 语义。

HITL interaction lifecycle 由 `session/interactions.ts` 持有：approval/clarification/recovery/takeover request、decision、expiry、human-control stage 与 orphan 判定都通过 `InteractionService` 完成。SessionManager 只提供读取 Session、resume/control retained execution、终止 Session、设置 human-control 等窄端口；coordinator 不持有 SessionStore/storage/reservation 实现。

Durable continuation 由 `session/continuation.ts` 持有：settle 时替换/导出 continuation image，restart 时 load/restore/validate、重新获取 task reservation，并在 `ready()` 完成后开放 orphan 判定。SessionManager 不直接调用 continuation storage API，只提供 attach paused result、register run、interrupt/release 等生命周期端口。

详见 `Runtime/AgentSession.md`。

## Workbench backend

`workbench/` 是当前新增代码中最重要的一块之一。它提供真正的 document/service model：

- persistent Chat + branches；
- Program draft/CAS；
- Procedure/Recovery/Page Knowledge resource documents；
- AutomationRun service；
- opaque EntityRef registration/reveal orchestration；
- facade，把上述能力收敛成 Product transport API。

详见 `Runtime/Workbench.md`。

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

详见 `Runtime/Debugger.md`。

## Product projection

`product/` 和 `workbench/presentation` 坚持一个原则：**产品 UI 不直接消费 raw Agent/runtime 对象**。

内部 id、selector、tool args、credential、raw JSON result 必须在进入产品 projection 前被裁剪/脱敏。

## Workspace factory

`workspace/factory.ts` 是 harness 内部的主要 composition point。它把当前 workspace 的：

```text
executor tool deps
+ model runtime
+ conversation store
+ program executor/library/saver
+ Agent runners
+ Session service
+ Workbench facade
+ Run service
+ Entity service
+ Resource service
```

组装成 `WorkspaceAgentFactory`，实现 `@rpa/workspace` 定义的 Agent composition port，再由 Workspace aggregate 在构造时注入当前 workspace 的能力。

这里允许认识多个高层 subsystem，但它不应该把具体业务逻辑重新塞进 factory。

## 未来拆包

最明显候选：

```text
harness/src/workbench
harness/src/debug
harness/src/session
```

当前先保持 harness 作为单一 package，是因为这些模块仍共享 session/execution/conversation contract。拆分前必须先证明依赖能成为 DAG。

## 关键不变量

1. harness 不 import Playwright，也不持有 Page/Locator；浏览器物理执行只能通过 Workspace/Executor capability。
2. visible transcript/product state 不是 model context source of truth。
3. Session、Chat、Run 是三个不同生命周期对象。
4. HITL 用 typed interaction，不用自由文本 prompt 模拟协议。
5. debug/rollback 必须验证 World lineage，不能逻辑上“假装回滚”。
6. secrets/raw tool payload 在产品 projection 前裁剪。
7. workspace factory 负责 wiring，不负责新增 domain state machine。
8. Workbench Entity service 只保存 opaque reveal handle 与内部 semantic key mapping，tab/Page/locator 解析分别属于 Workspace/Executor。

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
