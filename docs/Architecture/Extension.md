# 浏览器扩展

## 概述

`app/extension` 是 Chrome MV3 应用，不是底层 package。它负责浏览器生命周期 adapter、Action WebSocket transport、content surface、Annotator 与 Automation Workbench UI。

当前 Extension 内 `content` 与 `product` 仍有应用内双向协作，因此第一阶段保持为一个 app 闭包；待内部依赖单向化后再继续拆 package。

## 目录

```text
app/extension/src/
├── actions/      # extension-side Action protocol/gateway
├── background/   # service worker wiring / browser lifecycle
├── content/      # 网页注入 surface 与 Workbench mount bridge
├── annotator/    # Page Knowledge authoring UI
├── product/      # Automation Workbench UI
├── shared/       # extension app 内共享 transport/types
├── entry/        # service worker/content entry
└── start/        # newtab control surface
```

Extension 当前直接 workspace package dependency 只有 `@rpa/shared`，用于 Action transport 与共享 annotator/entity contract；不直接 import executor/harness 内部实现。

## Action boundary

- `app/extension/src/actions` 是 Extension Action gateway。
- `background` 负责 Chrome lifecycle 与 wiring，不实现后端业务 runtime。
- request/reply/event 分类与 transport state 分离。
- workspace-scoped command 通过顶层 `workspaceName` 路由。
- control command 不使用顶层 `workspaceName`；需要选择目标 workspace 时使用对应 control payload 字段。
- 顶层禁止 `tabName`；具体 workspace command 可以在 payload 中携带 `tabName`。
- 顶层与 payload 不能同时声明 `workspaceName`。

Action 具体协议见 `docs/Contract/ActionProtocol.md`。

## Import boundary

Extension 的 import-boundary tests 保持以下约束：

- `actions` 不进入 `web_accessible_resources`。
- browser/page 可动态加载的 shared/content 链不能意外拉入 privileged action implementation。
- production source 不通过相对路径进入 `packages/*`；跨 workspace contract 必须使用 package exports。

## Browser lifecycle

`background/life.ts` 与 `background/cmd_router.ts` 把 Chrome tab/window lifecycle 映射为 Action：

1. explicit `tab.open/tab.bind` lifecycle 建立 binding identity 与 workspace/tab mapping；缺失 mapping 时 background 不生成 fallback binding。
2. background 通过 session WebSocket 发布/接收 tab lifecycle Action。
3. Workspace aggregate 与 PageRegistry 把同一 binding 映射到真实 Playwright Page。
4. content/product surface 只在已有 workspace/session scope 上执行产品动作。

不存在 `tab.init` 生成服务。

## Product surface

`packages/extension/workbench/` 是右侧 Automation Workbench 的前端实现；`app/extension` 只负责浏览器 composition/mount：

- Script / Chat persistent documents
- Run / resource documents
- Composer Agent / Build modes
- HITL interaction
- Settings / keybindings / Quick Open

它消费经过 sanitization 的 product projection，不读取 Agent session/runtime 内部对象。

## Snapshot ignore

注入业务页面的 Workbench/Annotator host 必须带 `data-rpa-snapshot-ignore`，避免产品 UI 污染被 Agent 观察的业务页面 Snapshot。

## 详细子系统文档

- Chrome service worker / binding：`docs/Architecture/ExtensionBackground.md`
- Content host / authoring bridge：`docs/Architecture/ContentRuntime.md`
- Workbench document UI：`docs/Architecture/WorkbenchFrontend.md`
- Annotator Canvas：`docs/Runtime/Annotator.md`
- Workbench backend contract：`docs/Contract/WorkbenchProtocol.md`
