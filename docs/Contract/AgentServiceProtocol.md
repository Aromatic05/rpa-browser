# Agent HTTP Service 协议

## 定位

每个 Workspace aggregate 可以拥有一个 `WorkspaceAgentService`。HTTP server 在：

```text
packages/agent/service/src/service/server.ts
```

默认：

```text
host: 127.0.0.1
agentPath: /agent
healthPath: /health
```

端口由 workspace `PortAllocator` 分配，或通过 fixed service binding 指定。

这份 HTTP API 主要用于外部/诊断/兼容调用。Extension 普通 Workbench 路径优先通过 trusted workspace WebSocket 的 `agent.product` Action，不把 service URL/token 暴露给页面。

## Health

```http
GET /health
```

返回：

```json
{
  "ok": true,
  "serviceName": "agent",
  "workspaceName": "...",
  "agentPath": "/agent"
}
```

Health 不执行 Agent。

## Synchronous run

```http
POST /agent
```

Body 为 `AgentRunRequest`。服务创建 tracked Session 并等待结果，响应 header：

```text
x-session-id: <sessionId>
```

这适合单次同步调用，不是 Workbench 多轮 Chat API。

## Session API

### Start/list

```http
POST /agent/sessions
GET  /agent/sessions
```

POST 返回 202 + SessionSnapshot；GET 返回 session list。

### Status

```http
GET /agent/sessions/<sessionId>
```

### Report

```http
GET /agent/sessions/<sessionId>/report
```

Report 不存在返回 404，不返回空成功对象。

### Cancel

```http
POST /agent/sessions/<sessionId>/cancel
```

控制真实 SessionManager execution。

### Prune

```http
POST /agent/sessions/prune
```

Body 可包含：

```text
maxAgeMs >= 0
maxCount integer >= 0
```

## Interaction API

```http
GET  /agent/sessions/<sid>/interactions
GET  /agent/sessions/<sid>/interactions/<iid>
POST /agent/sessions/<sid>/interactions/<iid>/approve
POST /agent/sessions/<sid>/interactions/<iid>/deny
```

Approve/deny body 必须带 Interaction `revision`；deny 还要求 actor/reason。

这是 revision-CAS HITL API，不允许对 stale card 静默重试。

更完整的 clarification/recovery/takeover typed control 当前通过 Product command/Action plane 暴露。

## Product compatibility HTTP API

### Workspace

```http
GET /agent/product
```

返回 Task-centric `WorkspaceProductView`。

### Library

```http
GET /agent/product/library
```

如果 workspace 没有真实 Library provider：

```text
404 ERR_LIBRARY_UNAVAILABLE
```

不是返回空数组假装“库为空”。

### Authoring

```http
POST /agent/product/authoring/begin
POST /agent/product/authoring/end
```

Begin：

```json
{"activity":"annotate"}
```

或：

```json
{"activity":"teach","teachKind":"procedure|recovery|demonstration"}
```

End：`saved | discarded`。

### Tasks

```http
POST /agent/product/tasks
GET  /agent/product/tasks
GET  /agent/product/tasks/<taskId>
GET  /agent/product/tasks/<taskId>/diagnostics
GET  /agent/product/tasks/<taskId>/events?afterSeq=N
```

`events` 只对仍由 Session retention 保留的 task 有效。task 被 prune 后，该 endpoint 与 task/diagnostics 一样返回 `404 ERR_NOT_FOUND`；legacy Product event cache 不构成独立历史 owner。

控制：

```text
POST .../<taskId>/pause
POST .../<taskId>/resume
POST .../<taskId>/stop
POST .../<taskId>/retry
POST .../<taskId>/save
POST .../<taskId>/approve
POST .../<taskId>/deny
POST .../<taskId>/answer
POST .../<taskId>/recovery
POST .../<taskId>/takeover
POST .../<taskId>/return-control
```

这些是 legacy Task compatibility API。Workbench Chat/Program/Run verbs 见 `Contract/WorkbenchProtocol.md`，普通 Extension 使用 `agent.product` Action plane 调用。

## Authorization

每个 route 映射到 endpoint capability：

```text
run
sessionStart
sessionList
sessionStatus
sessionReport
sessionCancel
sessionPrune
```

Security 开启时：

- 未认证 -> 401 `ERR_AGENT_AUTH_REQUIRED`；
- capability 不足 -> 403 `ERR_AGENT_FORBIDDEN`。

## Error mapping

主要 HTTP：

```text
400 bad args / product validation
401 unauthenticated
403 forbidden
404 missing resource/session/task
409 stale revision / activity conflict / product state or revision conflict
405 wrong method
500 unexpected internal error
```

ProductCommandError 保留 `code`，稳定类别包括 `ERR_STALE`、`ERR_ACTIVITY_CONFLICT`、`ERR_CONFLICT`、`ERR_BAD_STATE`、`ERR_BAD_ARGS`、`ERR_NOT_FOUND`。未知 Product code 和非 Product 的 storage/corruption failure 走 500，不能默认降级为 400。

## Service lifecycle

WorkspaceAgentService：

```text
stopped -> starting -> running -> stopping -> stopped
                    \-> failed
```

`start()` 先 `sessions.ready()`，完成 durable Session hydration 后才监听服务，避免 HTTP/Action 早期请求观察到未恢复的 Session state。

## 关键不变量

1. HTTP service 与 Action `agent.product` 共用同一个 ProductController/SessionManager。
2. 不能因两个 transport 存在就形成两套状态。
3. Extension 普通页面不读取/持有 Agent HTTP token。
4. Session API 与 Workbench Chat API 不混淆。
5. stale revision/activity conflict 返回显式 409/typed error。
6. response/error 经过相应 sanitization 边界。
