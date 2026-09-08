# Product Projection 与可见信息边界

## 定位

Product projection 分布在：

```text
packages/agent/service/src/product/
packages/agent/workbench/src/presentation/
packages/agent/workbench/src/chat/tool_presentation.ts
packages/extension/workbench/src/shell/sanitize.ts
packages/extension/workbench/src/shell/sanitizeWorkspace.ts
```

目标不是“把 runtime JSON 渲染漂亮”，而是建立一条明确的信任边界：**运行时事实先转换成有限产品 contract，UI 只消费该 contract。**

## 两层产品模型

当前仓库有：

1. `packages/agent/service/src/product/`：legacy Task-centric projection；
2. `packages/agent/workbench/src/`：document-centric Workbench projection。

Task compatibility layer 仍提供旧入口/历史 task projection；Chat/Script/Run/Resource 新能力属于 Workbench。

## Semantic BrowserAction

运行时会产生 `SemanticActionIntent`：

```text
presentationActionId
classification
status
physical toolName?
businessVerb/businessLabel?
semantic entity?
value?
risk?
source?
attempt?
error?
```

Presentation reducer 只对 control/effect 生成 action；`classification=read` 的 observation/probe 默认 silent。

## Coalescing

一个业务动作可能物理执行多次：

```text
start
 -> retry
 -> retry
 -> success
```

只要 `presentationActionId` 相同，Product 只更新**同一个** BrowserAction block，并增加 attempts。Retry/failed attempt 不能刷成多个“点击了提交”条目。

## Verb precedence

可见 verb 优先级：

```text
businessVerb / businessLabel
> runtime conservative verb
> safe mapping from toolName
> neutral mutation label
```

Raw tool name 不直接作为用户-facing 业务含义。

## EntityRef

Product Entity 只包含：

```text
opaque entityId
human label
semantic kind
opaque pageOrTab?
opaque revealTarget?
sensitivity
resolvable
```

绝不能包含 raw nodeId、selector、a11y id、Locator object。

## Value presentation

Value 根据 sensitivity：

```text
none    -> bounded readable value
pii     -> bounded/safe presentation
secret  -> never render secret
```

即使 runtime 内部知道真实 fill value，Product block 也不能自动输出密码/API key。

## Tool Call presentation

Persistent Chat 有 typed Tool Call 与 Tool Output block，但不是 raw trace：

```text
tool name family
classification
human title
bounded fields
status
sanitized output summary
```

禁止把：

- raw args；
- raw JSON result；
- duration/token dump；
- selector/node id；
- secret
直接塞进普通 Chat。

Developer surface 可展示更多诊断，但仍需 redaction/bounds。

## Thinking

Chat 可以显示 provider-visible Thinking stream，因为它是模型实际输出的一类内容；它与隐藏 chain-of-thought 不是同一个概念。只有后端明确发出的 thinking block 才能投影，UI 不凭“Pending”状态自行生成推理文案。

## Task status truthfulness

Legacy Product projection 将 Session state 映射成：

```text
running
paused
waiting_for_user
completed
failed
cancelled
interrupted
```

关键规则：Session `paused` 并不自动等于 `waiting_for_user`。

- 用户 Pause 且 resumable -> paused；
- 有 pending Interaction -> waiting_for_user；
- 没 interaction、没 resumable 的 orphan pause -> failed。

这样避免 UI 永久卡在“Waiting for you”但实际上没有任何可处理卡片。

## Product event log

Task compatibility controller 将 Session activity 投影成 bounded event log。Persistent Workbench Chat 已拥有更丰富的 thinking/tool/browser action FSM，因此 legacy Task stream不会再把这些新 block 重新降级成原始 timeline。

legacy event log/tracker 只是 Session 的进程内派生缓存，不拥有独立 retention。`SessionManager` 的 retained Session 集合是 authority：Session retention 删除 task 后，下一次 Product sync 同时删除该 task 的 tracker/event cache，`events(taskId, ...)` 返回 `ERR_NOT_FOUND`，不能继续暴露已被 retention 删除的历史。

## Sanitization ownership

Sanitization 不只做一次：

```text
runtime
 -> harness product projection
 -> transport envelope
 -> extension sanitize adapter
 -> DOM renderer
```

每层都应拒绝 unknown shape，而不是“多一层所以前一层可以不管”。

## 普通 UI 禁止内容

普通产品 surface 不出现：

- provider/model/session id/run id；
- selector/node id/ref；
- raw transport payload；
- credential/token/API key；
- hidden reasoning；
- fake percentage/tool count/progress；
- unsupported backend capability 按钮。

## Developer mode

Developer mode 是 bounded diagnostics，不是关闭 sanitization：

- 可以显示 session/context/cache 等内部状态；
- 仍不能显示 credential/raw secret；
- 仍不能让任意 runtime object stringify 进 DOM。

## 关键不变量

1. Product state 必须来自 authoritative backend facts。
2. read-only observations 默认不制造 semantic action。
3. retry 通过 presentation identity 聚合。
4. EntityRef/value/tool output 都在进入 UI 前裁剪。
5. orphan pause 不能伪装等待用户。
6. Workbench 与 legacy Task projection 不互相降级。
