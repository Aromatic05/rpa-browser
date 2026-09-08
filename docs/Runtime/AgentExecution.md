# Agent Execution：Program-first、ReAct 与模型循环

## 定位

Agent execution 位于 `packages/agent/harness/src/execution/`。当前存在两条明确路线：

```text
program          Program-first Agent（默认）
react-baseline   ReAct baseline（对照/评估）
```

`createAgentExecutionRouter` 根据 `AgentExecutionMode` 选择 runner；调用方不应该绕过 router 自己拼 runner。

## Program-first 路线

核心原则：

```text
Goal
 -> inspect World / knowledge
 -> author or choose DSL Program
 -> validate
 -> execute Program through executor
 -> inspect outcome/debug pause
 -> repair/continue
```

Agent 的浏览器写操作优先通过 Program 执行，而不是无限自由 tool loop。

### 可用能力

Program-first runner 组合：

- read-only browser tools；
- planning control tools；
- Program executor；
- Program library/saver；
- knowledge catalog/inspect；
- model runtime；
- native conversation store；
- governance；
- retained debugger/recovery。

### Program object

```ts
{
  source: string
  input: Record<string, unknown>
  debug?: {
    breakpoints?
    initialMode?
  }
}
```

Program execution 返回：

```text
completed | paused | failed | aborted | invalid
```

`debug.breakpoints` 只有一种 identity：当前 Run root source（runtime `programId = main`）中的 source line，可附带 pure compute condition。嵌套 checkpoint/procedure 是独立 program/source coordinate，不继承 root editor 的同号行 breakpoint；需要进入子程序时使用 Step Into，而不是 AST path breakpoint。

暂停时还可以带 `AgentProgramDebugHandle`，指向真实 retained `DslDebugExecutionSession`。

Program-first 的 orchestration 进一步分开：`program/runner.ts` 只组装 tools/governance/route；`program/control_loop.ts` 持有同一 Pi AgentSession 的 retained control state；`program/continuation.ts` 负责把 retained Program pause 转成 lazy `AgentRunContinuation`，包含 durable image export、resume outcome mapping 与 World conflict translation。Runner 不直接实现 continuation 语义。

## ReAct baseline

ReAct runner 使用同一 model/runtime/tool infrastructure，但允许传统：

```text
model -> tool -> observation -> model -> ...
```

它主要用于：

- baseline comparison；
- fault/eval corpus；
- 保留非 Program-first 兼容路径。

产品默认 mode 是 `program`。

## Native Pi AgentSession

`packages/agent/harness/src/agent/loop/pi_session.ts` 封装 Pi AgentSession。

Agent loop 必须保持真实多轮状态：

- structured roles；
- tool call/result；
- thinking/output；
- provider cache identity；
- steer/followUp/abort。

不能把每条用户消息转换成一个全新的无上下文 task。

## Activity events

Runner 可以向上层实时发：

```text
assistant_text_delta/end
assistant_thinking_started/delta/end
tool_started
tool_output_update
tool_finished
browser_action
```

SessionManager 再把它转换为：

- persistent Workbench Chat blocks；
- 兼容 Product task event（有限子集）。

`browser_action` 是 semantic presentation，不是 raw Step/tool args。

## Agent tool 分类

Agent browser tool 被分类为：

```text
read
control
effect
```

分类用于：

- governance；
- context budget；
- product presentation；
- post-error effect accounting。

工具结果进入 provider context 前会经过大小限制/序列化，避免巨大 JSON 直接污染上下文。

## Context accounting

`agent/tools/context/` 负责：

- provider-visible chars/bytes；
- per-turn budget；
- tool result size cap；
- error serialization；
- cache/input usage diagnostics。

Context budget exceeded 是显式 runtime 事件/错误，不通过静默截断所有语义来伪装正常。

## Knowledge seam

`knowledge/discovery/` 为 Agent 提供 compact catalog + explicit inspect：

```text
catalog -> 只给轻量 metadata
inspect -> 用户/Agent 明确选择后加载细节
```

目标是避免每轮 prompt 都注入全部 Automation/Procedure/Page Knowledge 内容。

## Governance

Governance 对工具/effect 做计数与决策：

- max turns；
- max tool calls；
- max world effects；
- post-error effects；
- recovery attempts；
- irreversible approval policy；
- wall clock deadline。

Governance stop 会成为真实 `AgentRunResult.governance.stopReason`，Session 再映射为 failed，而不是让 model 输出“完成”覆盖事实。

## Program effect summary

Program execution 记录每个 effect：

```text
sequence
stepName
status
worldBefore
worldAfter
compensates?
```

这给 debug transaction、report、Run projection 提供事实来源。

## Typed control continuation

HITL resolution 不重新塞一段自然语言到 prompt，而是进入 typed `AgentControlInput`：

```text
deny
clarification-answer
recovery-choice
takeover-return
interaction-timeout
```

同一个 retained Agent control loop 消费这些输入。

## Attachments

`AgentRunRequest` 支持 text/image attachment。`materializeAgentUserInput` 负责把 attachment 变成 model input，但 product Chat 仍保存 typed attachment metadata/payload，不把大文件展开在 Composer 文本中。

## 关键不变量

1. Program-first 是默认，不退化为自由 effect tool loop。
2. ReAct baseline 与 Program route 共享基础设施但保持可区分结果。
3. Pi conversation 是结构化持久状态，不由 UI transcript 重建。
4. tool activity 与 semantic browser action 是不同 projection。
5. typed HITL input 不用 prompt 文本代替。
6. governance 结果高于 assistant 自述。
7. context/tool output 必须有可观测预算。

## 相关文档

- `Runtime/AgentSession.md`
- `Runtime/Debugger.md`
- `Runtime/Workbench.md`
- `Architecture/AutomationModel.md`

## 进一步阅读

- `Runtime/Conversation.md`
- `Runtime/ModelRuntime.md`
- `Runtime/Governance.md`
- `Runtime/AgentObservability.md`
