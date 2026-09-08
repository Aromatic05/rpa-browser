# HITL Interaction 状态机

## 定位

Interaction 位于 `packages/agent/harness/src/agent/interaction/`，是 Agent/Run 与用户之间的 typed HITL 协议。它不是普通 assistant 文本，也不是 UI 本地状态。

当前 kind：

```text
approval
clarification
recovery_decision
takeover
```

每种 kind 有独立 payload 和独立 resolution；不存在通用 `prompt: string` 让前端猜怎么处理。

## InteractionRecord

```ts
{
  id
  runId
  sessionId
  kind
  status
  stage?
  createdAt
  deadlineAt
  revision
  payload
  decision
  internal?
}
```

`internal` 只用于后端去重/执行关联，不进入普通产品 projection。

## Status

```text
pending
 -> approved
 -> denied
 -> answered
 -> resolved
 -> cancelled
 -> expired
```

终态不可再次决策。

Takeover 额外有：

```text
offered -> active -> returnControl/resolved
```

## Event sourced

Interaction repository 保存：

```text
created
staged
decided
cancelled
expired
```

`projectRecord()` 从 event log 重建 record。

每个后续 event 必须满足：

```text
event.revision == record.revision + 1
```

因此用户在旧卡片上重复点击时会得到 stale/concurrency error，而不是覆盖新决策。

## Approval

Payload：

```ts
{
  kind: 'approval'
  actionName
  summary
  risk
}
```

risk 使用统一 effect reversibility：

```text
unknown | reversible | compensatable | irreversible
```

Decision：approve 或 deny。Deny 必须有明确 reason，可带 requestedAlternative。

## Clarification

Clarification 带 bounded schema：

```text
text
number
 date
select
```

可限制 allowed/min/max/maxLength/default。

Answer 在 Interaction service 中先按 schema 校验，前端校验只是 UX；后端验证才是事实边界。

### Timeout default

默认情况下 expiry 不是隐式 answer。只有 schema 明确：

```text
safeOnTimeout: true
+ default
```

且 Session policy 允许时，才可以在 timeout 使用默认值。

## Recovery decision

Payload 只暴露 backend 已计算的 option：

```text
retry
repair
rollback
rewind
terminate
```

每个 option 带：

```text
id
label
eligible
block?
```

UI 只能提交 offered `optionId`；不能自己构造一个“Rollback”选项绕过后端 eligibility。

## Takeover

Takeover 用于真人临时接管：

```text
manual
teach
annotate
```

流程：

```text
offered
 -> beginGuidance(mode)
 -> active human control
 -> returnControl(mode, savedReference?)
 -> resolved
```

在 active guidance 期间普通 approve/answer 等决策被阻止，防止同一 Interaction 被两条控制流同时消费。

## Deadline

所有 Interaction 有 `deadlineAt`。决策发生时 service 再检查当前时间；过期则先转 expired。

Takeover active 阶段不会被普通 sweep 自动过期，以免真人正在操作时后台销毁接管状态。

## Session integration

SessionManager 把 retained execution 的 pause/request 转成 Interaction，并在决策后生成 typed `AgentControlInput`：

```text
deny
clarification-answer
recovery-choice
takeover-return
interaction-timeout
```

它不是把“用户选择了 retry”重新拼成一段聊天文本。

## Product projection

普通 UI 只看到 sanitized payload：

- approval：动作摘要 + risk；
- clarification：问题 + bounded field schema；
- recovery：有限 option + block reason；
- takeover：reason/scope/允许的 guidance mode。

不显示：

- raw tool args；
- Program source；
- hidden model reasoning；
- secret；
- internal program index。

## 关键不变量

1. Interaction 是 typed protocol，不是 free-form prompt。
2. revision CAS 防止 stale decision。
3. backend 再做所有 validation。
4. UI 不能创建 recovery/guidance option。
5. active takeover 与普通决策互斥。
6. timeout 不默认提交答案，除非 schema 明确允许。
7. Session pause 只有存在真实 Interaction 才投影 `waiting_for_user`。
