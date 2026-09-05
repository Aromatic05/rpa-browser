# Extension Content Runtime

## 定位

`app/extension/src/content/` 是普通网页 content surface 的宿主层，当前接近 10K 行。它不是业务 DOM 自动化执行器；真实 browser automation 在 Agent/Executor + Playwright。

Content runtime 的职责是把 Extension 页面上下文能力组合为：

```text
Workbench shell
Agent compatibility UI
Teach / Recording UI
Annotator session
Entity Rules inspector
page token bridge
URL change bridge
Workbench transport adapters
```

## 目录职责

```text
product_mount.ts                 Workbench + controller composition
product_controller.ts            Product view refresh/authoring glue
workbench_documents.ts           Workbench backend client adapter
workbench_program_documents.ts   Script Program service adapter
annotator_session_controller.ts  Annotator Canvas session lifecycle
checkpoint_recorder_ui.ts        Procedure/Recovery Teach UI
entity_rules_browser_ui.ts       persisted Page Knowledge inspection/preview
agent_session_ui.ts              legacy/developer Agent Session UI
floating_ui.ts                   older compatibility floating surface
panel_actions.ts                 page-scoped Action helpers
token_bridge.ts                  binding name bridge into page session storage
url_change_bridge.ts             SPA/page URL change reporting
```

## Product mount

`product_mount.ts` 是普通页面 Workbench 前端 composition：

```text
ProductBackendClient / WorkbenchBackendClient
+ typed Action dispatcher
+ language service
+ tab/keybinding preference stores
+ authoring bridge
 -> createProductController
 -> mountProductUI
```

Mount 幂等，不能重复创建 controller/timer/Workbench。

## Authoring bridge

Content runtime 不重新实现 Teach/Annotate backend；它调用真实既有能力并只根据真实 reply 更新 Product projection。

### Procedure / Recovery Teach

复用：

```text
checkpoint.record.start/get/stop/save/cancel
```

并挂载 `checkpoint_recorder_ui.ts`。

### Demonstration

复用 generic recording：

```text
record.start/get/stop/save/clear
```

Demonstration 与 Procedure recorder 不能混用；它是 Step recording，不是 structured checkpoint。

### Annotate

复用 `AnnotatorSessionController` 打开独立 Annotator Vue canvas；Content runtime 只负责 owner/session/overlay lifecycle 和 Product activity projection。

## Reservation ordering

Authoring 的正确顺序：

```text
1. backend acquire Workbench activity reservation
2. reservation success
3. open recorder / annotator UI
```

如果 backend start/open 失败，要 release reservation，而不是 UI 保持一个假的 recording/annotating 状态。

## Workbench backend adapter

`workbench_documents.ts` 把 `WorkbenchBackendClient` 的 Chat/Run/Resource contract 映射成产品 UI model。

原则：

- 不自行推测 Run/Chat 状态；
- strip backend internal metadata；
- forward typed identity exactly；
- backend missing/unsupported 显示 unavailable，不造空成功对象。

`workbench_program_documents.ts` 同理，把 backend ProgramDocument 映射成 Script editor service，并保留 revision/CAS conflict。

## Token bridge

业务页面需要一个稳定 binding name 让 Extension background/Playwright 对齐。Content 只读写由 background/runtime 分配的 binding；不自行生成替代 token。

因此：

```text
background owns binding lifecycle
content mirrors binding into page-side storage/bridge
executor PageRegistry resolves same binding to Page
```

## URL change bridge

SPA `history.pushState/replaceState/popstate` 等页面变化不会创建新 tab。URL bridge 把页面 URL 更新通知 Extension runtime，供 tab report/recording/session observation 使用。

它不把 URL change 当作新的 workspace identity。

## Legacy compatibility UI

`agent_session_ui.ts` / `floating_ui.ts` 仍存在用于 developer/compat flows：Session list/report/HITL 等。

当前普通产品入口是 document Workbench；新增产品能力不要继续堆进 legacy floating panel。

## Page DOM ownership

Content UI 通常使用 Shadow DOM/overlay，必须：

- 产品 chrome 标记 snapshot-ignore；
- 退出时移除 overlay/listener；
- 非 authoring 状态不截获业务页面 pointer；
- Annotate/Teach 捕获 pointer 时有明确 owner；
- stale async response 不能 revive 已关闭 panel/session。

## 关键不变量

1. Content runtime 不执行 Playwright automation。
2. Authoring 必须先拿 backend reservation。
3. UI 状态来自真实 Action outcome。
4. Demonstration 与 structured Teach 分开。
5. content 不自行创造 binding identity。
6. Workbench transport adapter 不猜 backend 状态。
7. close/unmount 清理 listener/session/overlay，迟到响应不能复活 UI。

## 相关文档

- `Architecture/WorkbenchFrontend.md`
- `Runtime/Annotator.md`
- `Runtime/WorkspaceAndTab.md`
- `Contract/WorkbenchProtocol.md`
