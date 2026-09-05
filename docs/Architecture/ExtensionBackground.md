# Extension Background Runtime

## 定位

`app/extension/src/background/` 是 Chrome service worker 的 runtime router。它拥有 Chrome tab/window 事件、binding 映射与 content/background 消息路由，但不拥有 Automation workflow/browser executor。

主要文件：

```text
state.ts       RouterState
life.ts        Chrome tab/window lifecycle + binding
cmd_router.ts  runtime message / Action router
projection.ts  inbound Agent Action -> local mapping projection
```

## RouterState

持有：

```text
chromeTabNo -> {bindingName,lastUrl,windowId,updatedAt}
bindingName -> {workspaceName,tabName}
activeChromeTabNo
activeWindowId
```

另有 tab/workspace activation throttle key/time，抑制浏览器事件短时间重复回传。

State 可以 snapshot/restore，用于 service worker runtime 重建；restore 后 throttle state 清零。

## Binding ownership

当前 background **不再在缺失 mapping 时 fallback 生成 binding**。

`ensureBoundTabRef`：

1. 查当前 chrome tab state；
2. 可接收 preferred binding；
3. preferred binding 必须未被另一个 Chrome tab 占用；
4. binding 必须已经有 `bindingName -> workspace/tab` mapping；
5. 否则返回 null。

实际新 tab binding 由 explicit `tab.open/tab.bind` lifecycle 建立。

## Inflight dedupe

`life.ts` 对每个 Chrome tab 维护 `inflightByChromeTab`，同时到达的 HELLO/ENSURE 等请求复用同一个 binding promise，防止重复 claim/bind。

## Chrome lifecycle

Background 监听：

```text
tabs.onCreated
onUpdated
onActivated
onRemoved
onAttached
windows.onFocusChanged
windows.onRemoved
runtime.onStartup/onInstalled
```

并把真实事件映射成 Agent Action：

```text
tab.activated
tab.closed
```

Tab open/bind/setActive/close 命令则由 Agent -> background 执行真实 Chrome API。

## tab.open

Agent `tab.open` 到达后：

```text
chrome.tabs.create
 -> commandCreatedTabs mark
 -> ensureOpenedAndBound(createId)
 -> establish mapping
```

`createId` 用于 executor 与 Chrome async create side effect 对齐。

## Content messages

`cmd_router.ts` 处理：

- HELLO；
- ENSURE_BOUND_TOKEN；
- ACTION；
- Annotator session storage；
- model settings open 等有限 runtime message。

对于 workspace-scoped Action，background 只在 sender 已有明确 mapping 时附加 workspace/tab scope；不能把未知 sender 自动塞进 active workspace。

## Annotator session storage

Annotator draft 使用 `chrome.storage.session`，key 必须以：

```text
rpa.entity_rules.annotator.draft:
```

开头。Background 只提供 get/set/remove，不接受任意 storage key，从而避免 Annotator message 变成通用 storage RPC。

## Product transport

普通 Product request 通过 content -> background -> trusted workspace WS -> `agent.product`。

Background 不从 `chrome.storage` 读取一个任意 backend base URL，不把 Agent HTTP bearer token 注入网页。

## Inbound Agent projection

Agent Action reply/event 到达后，background 通过 `projection.ts` 更新 RouterState，例如 workspace/tab binding sync。之后再通知对应 content surface refresh。

## 关键不变量

1. background 是 Chrome lifecycle authority，不是 Workflow authority。
2. binding 缺失时不生成 fallback identity。
3. 一个 Chrome tab 的并发 bind 请求 single-flight。
4. workspace-scoped Action 只在 sender mapping 明确时补 scope。
5. product transport 走 trusted WS，不向 page 暴露 HTTP auth。
6. Annotator storage message 只允许专用 key namespace。
