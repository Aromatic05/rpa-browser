# Agent Session 与持久执行生命周期

## 定位

Agent Session 由 `packages/agent/harness/src/session/` 管理。一条 Session 表示一次 Agent execution 生命周期；它不是 Chat document，也不是 AutomationRun。`service/` 只负责 Session 的 Workspace/HTTP composition，不拥有 Session 生命周期模型。

关系：

```text
Chat turn  ---- links ----> Agent Session
AutomationRun ------------> retained Program execution
Workspace ----------------> owns activity reservation/execution lease
```

同一个 Chat 可以有多个 turn，每个 turn 对应不同 Session；这些 Session 可以共享同一个 native model conversation。

## Session state

```text
running
  -> paused
  -> completed
  -> failed
  -> cancelled
  -> interrupted
```

含义：

- `running`：runner 仍在执行；
- `paused`：runner 已返回，但留下可继续的 Program/HITL 状态；
- `completed`：执行成功终止；
- `failed`：governance/program/runner 失败；
- `cancelled`：外部停止；
- `interrupted`：服务重启时发现旧 active session 且没有可用 durable continuation，终态且不可恢复。

`paused` 是 settled/retained state，但不是 terminal state。terminal 只有 `completed | failed | cancelled | interrupted`，这组语义由 Session domain 的 `isTerminalSessionState()` 唯一定义。终态不会重新变成 running。

## SessionSnapshot

持久投影包括：

```text
sessionId
state
createdAt / startedAt / endedAt
request summary
result
error
reportAvailable
resumable
interactions[]
```

Request summary 会记录 provider/model/conversation identity/execution mode/source 等执行元数据；产品普通 UI 不应直接展示这些内部信息。

## SessionManager

`createSessionManager` 提供：

```text
start / run / runTracked
pause / resume / cancel
status / list / report / prune
amend / followUp
interaction CRUD/decision
workspace Activity port
continuation restore
```

### start

`start()` 创建 Session 并异步驱动 runner。产品 Task start 在此之前必须从 Workspace 聚合持有的 canonical `WorkspaceActivity` 获取 `agent` Activity；SessionManager 只消费这个注入的 Activity port，不再拥有第二套 reservation 状态。

### pause

pause 请求作用于当前 live execution control。只有 runner 真正留下 retained execution 时 Session 才能成为可恢复 paused；不能因为用户点击 Pause 就立即伪造 paused。

### resume

resume 必须消费同一个 Session 的 continuation/control 状态。它不是重新创建一个新 Agent task。

### cancel

cancel abort 当前 live Pi AgentSession 或 retained execution，并等待状态进入稳定终态。旧 cleanup 不能影响后来新 Session。

## Live Pi control

当 runner 已经拥有真实 Pi AgentSession 时，通过 `bindLiveControl` 向 SessionManager 暴露：

```text
steer(text)
followUp(text)
abort()
```

- `steer`：当前 assistant tool batch 后追加用户修正；
- `followUp`：同一个 AgentSession 完成当前 turn 后继续；
- `abort`：终止真实 Pi session。

这解决了“每条消息重新创建 Session/Agent loop”的错误模型。

## Activity ordering

Session activity relay 持有 assistant text/thinking 的 debounce buffer 与 thinking FSM。`SessionManager` 不直接管理这些 buffer；runner 成功、失败或取消进入 settled state 之前，必须先调用 relay 的完整 `flush(sessionId)`：同步 drain assistant text/thinking，取消 pending timer，并在 upstream 遗漏 `assistant_thinking_end` 时闭合仍 active 的 thinking block。

因此 terminal/paused Session 一旦对外可见，就不能再由旧 debounce timer 发布迟到 activity；thinking 切换到 text/tool action 时也先由 relay 闭合旧 thinking FSM。自然收到的 `assistant_thinking_end` 仍只投影一次。

## Session 与 Conversation

`AgentRunRequest` 可以携带：

```text
conversationId
conversationTurnId
```

Session 是 execution identity，Conversation 是 model history identity。

因此：

```text
Chat A / branch main
 turn1 -> Session S1
 turn2 -> Session S2
 turn3 -> Session S3

S1/S2/S3 仍可 append 到同一 native Pi conversation
```

编辑/分支/Regenerate 需要基于真实 conversation entry range fork，而不是把用户可见 transcript 重新拼成 prompt。

## Pause 与 Interaction

Session paused 有三类主要来源：

1. 用户 Pause，且 runtime 可 resume；
2. Program barrier/approval；
3. model 请求 typed clarification/recovery/takeover。

SessionManager 会把需要用户处理的内容转成 InteractionRecord。

产品投影规则：paused 只有在：

- `pausedByUser && resumable` -> `paused`；
- 有 pending Interaction -> `waiting_for_user`。

其余 orphan pause 被视为 failure，不能显示成“等待用户”假状态。

## Interaction policy

SessionManager 支持：

```text
interactive
headless
```

Headless 模式遇到必须人工决定的 Interaction 时不能偷偷选默认答案。是否允许 timeout default 由具体 clarification schema 明确声明。

## Continuation

Program execution 可以导出 opaque JSON-safe image。Session storage 只保存 opaque image，不解析内部 DSL/debug 结构。

恢复时：

```text
load image
 -> workspace-specific ContinuationRestorer
 -> verify live WorldView
 -> rehydrate retained debugger
 -> resume same semantic execution
```

如果当前 World 与 image pause 时不一致，恢复必须失败为 world conflict。

## Persistence / restart

Session storage 持久化 metadata/report/continuation。启动时 `ready()` 负责恢复/标记旧状态：

- 有可靠 continuation 的 paused session 可保留 resumable；
- 旧 running 且没有 durable continuation -> interrupted；
- terminal state 保持 terminal。

## Report

每个 settled run 可以构建 `AgentRunReport`。report 与 SessionSnapshot 分离，普通 list 不需要加载完整 trace/report。

## Retention

Session retention 只删除 terminal Session。`paused` 即使 runner 已返回，也仍拥有可恢复 continuation/HITL/reservation，因此 `maxAgeMs` / `maxCount` 不能删除 paused state。

terminal Session 被 retention 删除后，SessionManager 同时清理其内存 auxiliary ownership：run id、live control、pause request、continuation handle、workspace task reservation，以及 Interaction repository 中属于该 Session 的 event history。Interaction 没有独立 retention authority；Session 已删除后不能只在 API 层隐藏而继续永久占用内存。

## Activity reservation

SessionManager 消费 workspace-level reservation port：

```text
none
 -> task(taskId)
 -> terminal release
```

Task 在 `running` 和 `waiting_for_user` 期间都继续持有 reservation。Standalone Teach/Annotate/Playback 使用同一 reservation domain，所以冲突直接拒绝，不排队。

## 关键不变量

1. Session != Chat != AutomationRun。
2. Session pause 必须由真实 retained execution 支持。
3. resume 继续原 Session，不新开一次任务模拟继续。
4. model conversation 不能由 sanitized transcript 重建。
5. orphan pause 不能投影为健康 waiting state。
6. restart 后旧 running 不可凭猜测恢复。
7. activity reservation 覆盖 HITL 等待期。
8. paused 是 retained/non-terminal，retention 只能删除 terminal Session。
9. terminal Session prune 必须同步释放 Session-owned auxiliary state；Interaction history 不独立于 Session retention。
10. Session settle 前必须完整 flush Activity relay；settled Session 后不能再出现旧 text/thinking timer 的迟到 activity。

## 相关源码

```text
packages/agent/harness/src/session/
packages/agent/harness/src/agent/conversation/
packages/agent/harness/src/execution/continuation/
packages/agent/service/src/product/projection.ts
```

## 进一步阅读

- `Runtime/Conversation.md`
- `Runtime/Continuation.md`
