# Workbench Product Command 协议

## 定位

Workbench 前后端通过 `agent.product` Action 携带 typed command envelope。协议定义在：

```text
packages/agent/service/src/product/command/
packages/agent/workbench/src/facade/contracts.ts
app/extension/src/shared/product_transport.ts
```

它与 legacy Product Task command 共用一个 transport envelope，但 Workbench verbs 有独立明确的 document/run 语义。

## 总原则

- command 必须是 object 且带 `verb`；
- 每个 verb 有 exact allowed fields，额外字段失败；
- unknown verb 失败 closed；
- opaque id 只用于协议定位，不直接显示给普通用户；
- backend result 必须再经过 Extension typed adapter/sanitization；
- Workbench API 不能携带 Playwright/selector/raw tool result。

## Snapshot

```text
workbenchSnapshot
```

返回当前 `WorkbenchSnapshot`：Chat、Program、active turn、Run 的轻量索引。

## Chat verbs

```text
chatOpen
chatCreate
chatRename
chatArchive
chatGet
chatAppendUser
chatBranch
chatSelectBranch
chatEditUser
chatRegenerate
chatPause
chatResume
chatStop
```

### `chatAppendUser`

输入：

```ts
{
  verb: 'chatAppendUser'
  chatId
  text
  attachments?
  tabName?
}
```

`text` 可以为空，前提是存在合法 attachment。Attachment 只接受 typed text/image payload；unsupported binary fail closed。

返回真实 Chat document/turn/assistant identity 和 Session link。

### Edit / Regenerate / Branch

这些命令基于明确 `turnId`。Backend 同时 fork native model conversation 和 Chat projection，不能只改前端文本历史。

### Pause / Resume / Stop

参数是 linked Agent `sessionId`，控制真实 Session。前端不能用 Chat id 猜当前 execution owner。

## Build verbs

```text
buildPropose
buildCommit
buildDiscard
```

`buildPropose` 输入当前 source + instruction，可选 Program name；返回 proposed source 和 semantic summary。

proposal 是临时对象：

- commit 才应用；
- discard 明确丢弃；
- stale source 不能覆盖更新后的 editor buffer。

## Program verbs

```text
programList
programOpen
programCreate
programUpdateDraft
programValidate
programValidateSource
programSave
programReload
programClose
```

`programSave` 支持：

```text
expectedRevision: string | null | omitted
```

Workbench 正常 editor save 默认使用文档当前 persisted revision；conflict 必须可见。

## Resource verbs

```text
resourceList
resourceOpen
resourceRead
resourceUpdateDraft
resourceValidate
resourceSave
resourceRename
resourceReload
resourceClose
```

Backend Resource kind：

```text
procedure | recovery | page_knowledge
```

Demonstration/Automation 是前端 Library reference document，不是 Resource text-edit backend kind。

## Entity verb

```text
entityReveal
```

输入：

```ts
{
  revealTarget: string
  mode: 'hover' | 'reveal'
  highlightMs?: number
}
```

`revealTarget` 是 opaque handle。前端不得发送 selector/node id 替代它。

## Run verbs

```text
runStart
runStartSource
runGet
runEvents
runPause
runResume
runStepInto
runStepOver
runStepOut
runRestart
runStop
```

### `runStart`

```ts
{
  automationName
  expectedRevision?
  input
  breakpoints?
}
```

运行已保存 Automation。expectedRevision 可以防止 UI 用过期 revision 启动。

### `runStartSource`

直接运行当前 buffer：

```ts
{
  source
  automationName?
  input
  breakpoints?
}
```

不要求先 Save，也不能偷偷持久化 source。

### Breakpoint

Breakpoint 是 typed：

```ts
{ line: positiveInteger, condition?: nonEmptyString }
```

wire parser：

- 拒绝额外字段；
- 拒绝重复 line；
- 通过 compiler 验证 condition；
- 按 line 排序。

### Run control

控制能力以 `AutomationRun.controls` 为准。UI 不能因为快捷键存在就假设后端支持 Step Out/Pause。

Restart 语义是“基于原冻结 launch spec 创建新 Run”，不是清空旧 Run 原地重启。

## Error semantics

Workbench/Product command error 会映射进 Action failure，同时 `details.productCode` 保留更精确产品错误，例如：

```text
ERR_ACTIVITY_CONFLICT
ERR_STALE
ERR_CONFLICT
ERR_BAD_STATE
ERR_BAD_ARGS
ERR_NOT_FOUND
```

Workbench domain error 先在 Service command boundary 映射成上述稳定 Product category；例如 Chat 已存在 -> `ERR_CONFLICT`，活动 turn 阻止 branch -> `ERR_BAD_STATE`，缺失 Chat/turn/proposal -> `ERR_NOT_FOUND`。分类只依赖 typed `code`，禁止再通过错误文案（例如 `/not found/`）推断语义。

未知 storage/corruption/invariant error 不得 fallback 成 `ERR_BAD_ARGS`，必须保留为 internal failure。Extension transport 再映射成 typed transport error；不能把所有失败都变成 HTTP/network error，也不能把内部错误伪装成用户输入错误。

## 安全边界

默认产品投影禁止暴露：

- raw selector/node ref；
- internal session/run id 作为可见文案；
- raw tool args/result；
- secret/API key；
- hidden chain-of-thought；
- arbitrary unvalidated Product command field。

## 兼容 Task verbs

同一 command 文件还定义 legacy task-centric verbs：

```text
workspaceView/modelStatus/configureModel
listTasks/startTask/taskView/taskDiagnostics/events
pauseTask/resumeTask/stopTask/retryTask
approve/deny/answer/recovery/takeover/returnControl
beginAuthoring/endAuthoring/librarySummary
```

它们仍是兼容入口；新的 document-centric Chat/Build/Run 不应重新依赖它们模拟 Workbench 功能。
