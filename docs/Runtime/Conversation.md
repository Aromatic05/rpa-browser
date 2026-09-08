# Native Agent Conversation 与分支

## 定位

`packages/agent/harness/src/agent/conversation/` 负责 **模型真正看到的持久 conversation tree**。它与 Workbench Chat document 分离：

```text
Workbench Chat
  -> user-facing event log / blocks / branches

Agent Conversation
  -> Pi SessionManager tree
  -> provider-visible messages/tool calls/results/compaction/model changes
  -> provider cache session identity
```

普通 UI transcript 永远不是模型历史 source of truth。

## 为什么不能从 Chat blocks 重建模型历史

Workbench Chat 会主动裁剪：

- raw tool args/result；
- selector/ref；
-内部 execution metadata；
- sensitive values；
-某些 runtime-only control event。

如果把这些 sanitized blocks 重新拼成下一轮 prompt，会同时破坏：

1. tool call/result 结构；
2. provider prompt cache identity；
3. Pi compaction/branch semantics；
4. 模型真实上下文连续性。

因此 Chat 只负责产品呈现；ConversationStore 负责 native model state。

## ConversationStore

接口：

```text
open(conversationId)
fork({sourceConversationId,targetConversationId,beforeTurnId?|throughTurnId?})
```

每个 workspace 拥有独立 store。

若配置 `dataDir`：

```text
<dataDir>/workspaces/<encodedWorkspace>/pi-sessions/
```

否则使用 Pi in-memory SessionManager。

## Chat tree 与 conversation branch

一个 Workbench Chat 对应一个 Pi session tree。Root conversation id 直接对应 Chat identity；branch conversation id 由 Harness conversation owner 的 `createAgentConversationBranchId()` 生成，具体持久化编码不属于 Workbench contract。

```text
root conversation id + opaque branch id
  -> createAgentConversationBranchId(...)
  -> durable branch conversation id
```

Harness 内部通过同一 identity codec 恢复 root conversation id，保证 fork 不跨 Chat session tree。上层不得解析或拼接 branch conversation id。

因此：

- New Chat -> 新 Pi tree/session identity；
- Chat branch -> 同一个 Pi tree 内 fork leaf；
- 切 branch -> 激活对应 native leaf；
- 不会复制一份文本历史创建“伪分支”。

## Stable Pi session identity

每个 Chat tree 使用：

```text
sha256(workspace + NUL + chatId)
```

派生稳定 session id，并暴露为 `modelSessionId`。

这个 identity 会被 cache-aware provider 使用。多轮 turn 继续同一 Chat 时保持 session identity，是 prefix/cache continuity 的一部分。

## Branch metadata 如何持久化

Pi SessionManager 自己持久化原生消息树。rpa-browser 只追加两类 custom entry：

```text
rpa-browser.conversation-pointer
rpa-browser.turn-link
```

### Conversation pointer

记录：

```text
conversationId -> 当前 branch leaf
```

### Turn link

记录：

```text
conversationId
turnId
beforeEntryId
afterEntryId
```

它把一个产品 Turn 精确绑定到 Pi entry range。

进程重启后 `reconstructMetadata()` 扫 Pi entries 即可恢复 branch leaf 与 turn boundary，无需另建一份镜像 conversation database。

## Turn lifecycle

### beginTurn

在 model run 前：

```text
activate conversation leaf
 -> capture current Pi leaf as beforeEntryId
```

若同 turn 已存在 link（例如重试恢复），复用其原始 before boundary。

### completeTurn

model/tool loop 结束后：

```text
read current Pi leaf as afterEntryId
 -> append turn-link custom entry
 -> move conversation branch head
```

因此产品 turn 与 native model history 有明确 range，不靠 timestamp/文本匹配。

### syncHead

某些 native Pi state 发生变化但不创建产品 turn 时，用 conversation pointer 推进 branch head，而不制造虚假 Chat turn。

## Fork semantics

Fork 只能指定一种边界：

```text
beforeTurnId
或
throughTurnId
```

不能同时提供。

### Before turn

```text
forkLeaf = turn.beforeEntryId
```

用于 Edit user message 等需要从该 turn 之前重新生成的操作。

### Through turn

```text
forkLeaf = turn.afterEntryId
```

用于从已有 turn 之后创建分支。

目标 conversation 已存在、source branch 不存在、turn link 不存在或跨 Chat fork 都明确失败。

## Chat Edit / Regenerate integration

Workbench `chatEditUser` / `chatRegenerate` 不只改 Chat event log：

1. 根据 `turnId` 找 native TurnLink；
2. fork Pi conversation 到正确 before/through boundary；
3. Workbench 创建/select branch；
4. 新 Agent Session 在新的 native conversation branch 上运行；
5. Chat blocks 再投影新结果。

这保证“编辑/重新生成/分支”是模型语义真实分叉，而不是 UI 视觉效果。

## 与 Agent Session 的关系

```text
Conversation = 长期 model history
Session      = 一次 Agent execution
Turn         = Chat 中一次 user -> assistant exchange
```

一个 Conversation branch 可以：

```text
Turn 1 -> Session S1
Turn 2 -> Session S2
Turn 3 -> Session S3
```

S1/S2/S3 结束后 conversation 仍继续存在。

## 关键不变量

1. sanitized Chat transcript 不用于重建 model context。
2. conversation branch 始终在同一个 Chat Pi tree 内 fork。
3. Turn 使用 exact Pi entry boundary，不通过文本匹配。
4. provider modelSessionId 对同一 Chat tree 稳定。
5. Session termination 不删除 Conversation。
6. Edit/Regenerate 必须同时 fork native conversation 与产品 branch。

## 相关文档

- `Runtime/Workbench.md`
- `Runtime/AgentSession.md`
- `Runtime/AgentExecution.md`
