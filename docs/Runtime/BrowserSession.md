# Workspace BrowserSession 生命周期

## 定位

`WorkspaceBrowserSession` 位于 `packages/workspace/src/browser/session.ts`。它与 BrowserContext、CDP、PageRegistry、Extension reload 一起属于单 Workspace 的 browser subsystem；Executor 只通过自己声明的 browser/PageRegistry port 使用其中需要的执行能力。

它负责：

```text
workspace-specific user-data
+ Action WebSocket
+ optional CDP port
+ BrowserContext
+ Extension readiness
+ start page binding
+ dev reload
= one WorkspaceBrowserSession
```

## 状态机

```text
stopped
  -> starting
  -> running
  -> stopping
  -> stopped
```

Start/stop 都有 single-flight promise。并发调用不会创建两个 BrowserContext。

`starting/stopping` 是真实生命周期状态；调用方不能把“start 已发起”直接投影成 running。

## Workspace isolation

每个 workspace 的 user-data：

```text
<userDataRoot>/workspaces/<workspaceName>
```

并拥有独立：

- action-ws port；
- managed CDP port（CDP managed mode）；
- PageRegistry；
- Extension session config。

不同 workspace 不共享运行中 BrowserContext。

## Browser mode

`RPA_BROWSER_MODE`：

- `extension`：使用正常扩展 Chromium context；
- `cdp`：连接 CDP。若 `RPA_CDP_ENDPOINT` 未设置，由 Workspace browser subsystem 启动受管 Chromium；若设置则连接外部 endpoint。

可配置：

```text
RPA_CDP_ENDPOINT
RPA_CHROME_PATH
RPA_CDP_CHROME_PATH
RPA_START_URL
```

## Start 顺序

当前 start 的关键顺序：

```text
1. status=starting
2. allocate action-ws port
3. optional allocate managed CDP port
4. start Action WS client/server bridge
5. create/start BrowserContext
6. find main Extension service worker
7. configure Extension runtime workspace/wsPort
8. wait rpa.runtime.ready matches build/session
9. open/resolve interactive start URL
10. wait newtab has a real tab binding
11. bind PageRegistry + Workspace tab
12. optional start Extension dev reloader
13. status=running
```

任何步骤失败都进入 cleanup，并最终回 `stopped`；不能残留“半启动 running”。

## Extension readiness handshake

BrowserSession 读取主扩展 service worker：

```text
manifestName == 'RPA Browser'
workerUrl contains /entry/sw.js
```

然后调用 worker 上的：

```text
__rpaSessionRuntime.configure({workspaceName, wsPort})
```

最终等待 storage 中 `rpa.runtime.ready` 满足：

```text
buildId == current build
manifestVersion == current manifest
workspaceName == requested workspace
wsPort == allocated port
sessionKey == `${workspaceName}:${wsPort}`
acceptsAnnotatorOpen == true
```

这避免“service worker 存在”被误判成 Extension 已经完成 runtime 初始化。

## Bootstrap page

配置 Extension 时会临时打开：

```text
http://127.0.0.1:<wsPort>/rpa-start?rpaRuntimeBootstrap=1
```

它的目的是唤起/配置扩展 runtime；成功后关闭，不属于业务 tab lifecycle。

## Start page binding

默认 interactive URL：

```text
chrome://newtab/?rpaWorkspaceName=...&rpaWsPort=...
```

除非 `RPA_START_URL` 明确覆盖。

BrowserSession 等待：

- newtab 页面真实存在；
- sessionStorage/runtime 已有 tab name；
- Workspace 已知该 tab；
- PageRegistry 能把同一真实 Page 绑定到该 tab name。

只有四者同时成立才认为 start page 已绑定。

## Lazy PageRegistry start

PageRegistry 的 `getContext` 在 BrowserSession 为 stopped 时可以触发 `session.start()`。这用于执行路径真正需要 Page 时 lazy start browser。

但 `workflow.open` 本身不触发 PageRegistry，因此打开 workflow 仍没有 browser side effect。

## Action WS

BrowserSession 管理当前 workspace 的 Action WebSocket server。Extension 发来的 Action 进入 Control dispatcher；Workspace/Executor 需要 Extension 完成 tab lifecycle 操作时也通过同一 session emit。

## Dev reload

当 `RPA_EXTENSION_AUTO_RELOAD` 开启时：

- Workspace browser reload watcher 发现受跟踪 Extension build 更新；
- reload 当前 context；
- 重新执行 Extension session configure/readiness；
- 不创建第二个 workspace session。

Reload 是开发能力；生产正确性不能依赖它。

## Stop

Stop：

```text
status=stopping
 -> close dev reloader
 -> close Action WS
 -> close BrowserContext / managed process
 -> reset RuntimeWorkspace tabs
 -> release ports
 -> status=stopped
```

清理使用 finally 保证 port/tab 状态恢复。

## 错误与 cleanup

Start 失败时会：

- 关闭 reload watcher；
- 关闭 WS；
- close context；
- reset tabs；
- release ports；
- status=stopped；
- 原错误继续抛出。

因此“启动失败但资源偷偷留着供下次复用”不是支持语义。

## 关键不变量

1. 一 workspace 一 live BrowserSession。
2. Extension readiness 必须匹配 build + workspace + port。
3. bootstrap page 不是业务 tab。
4. `workflow.open` 不启动 browser。
5. start failure 完整 rollback runtime resources。
6. stop 后 RuntimeTabs 与 Page binding 不保留旧 BrowserContext identity。
7. dev reload 不能改变生产 lifecycle contract。
