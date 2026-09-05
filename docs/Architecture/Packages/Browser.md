# `@rpa/browser` 浏览器基础设施

## 定位

`@rpa/browser` 是浏览器进程、BrowserContext、CDP、Extension reload 与 Page 绑定的最低层浏览器基础设施。它只负责“如何拥有并找到一个真实 Playwright Page”，不负责 Step、Workflow、Snapshot、Entity Rules、Agent 或产品语义。

依赖方向：

```text
@rpa/platform
      ^
      |
@rpa/browser
      ^
      |
@rpa/executor
```

`browser` 永远不能反向依赖 `executor`。

## Public facade

`package.json#exports` 只暴露四个入口：

```text
@rpa/browser/context
@rpa/browser/profile
@rpa/browser/registry
@rpa/browser/reload
```

它们分别对应：

- `context`：BrowserContext 生命周期和路径解析；
- `profile`：浏览器 profile / user-data 相关能力；
- `registry`：PageRegistry；
- `reload`：开发态 Extension reload。

实现位于 `packages/browser/src/runtime/`。

## Context manager

`runtime/context_manager.ts` 负责真实浏览器上下文的创建/关闭。它处理：

- Extension 模式与 CDP 模式；
- user-data 目录；
- Chromium 可执行文件；
- BrowserContext 创建与 teardown；
- 启动过程中需要的日志与错误传播。

它不创建 Workspace 语义。Workspace 对 BrowserContext 的 ownership 由 `@rpa/executor` 的 `WorkspaceBrowserSession` 提供。

## CDP launcher

`runtime/cdp_launcher.ts` 负责本地受管 Chromium 的 CDP 启动：

```text
allocate cdp endpoint
  -> spawn Chromium
  -> wait for endpoint
  -> hand endpoint to context manager
  -> terminate process tree on shutdown
```

这里的职责是进程级资源管理，不承担业务 tab lifecycle。

## PageRegistry

`runtime/page_registry.ts` 维护“稳定 binding name -> Playwright Page”的低层映射。

它解决的是两个问题：

1. 浏览器页面什么时候真正出现；
2. Extension 已知的 binding name 什么时候能与 Playwright Page 对上。

上层 `WorkspaceTabs` 才拥有用户/运行时可见的 tab 状态。也就是说：

```text
PageRegistry      = low-level Page binding
WorkspaceTabs     = workspace tab lifecycle
```

不能把两者重新合并成一个全局 tab registry。

## Extension dev reload

`runtime/extension_dev_reload.ts` 只用于开发态：

- 观察 Extension build stamp / tracked build inputs；
- 对当前 BrowserContext 触发受控 reload；
- 避免普通文件噪声导致重复 reload；
- 把 reload failure 写入 infra log。

生产运行时不应依赖 watcher 才能正确工作。

## 不拥有的能力

以下内容明确不属于本 package：

- `browser.click/fill/query/...` Step；
- Snapshot capture / canonical locator；
- tab.open / tab.close Action；
- workspace execution lease；
- MCP tool；
- Agent browser tool；
- Entity Rules；
- Product Workbench。

这些能力需要组合 browser primitive，但 ownership 在上层。

## 关键不变量

1. BrowserContext teardown 必须释放受管 Chromium/process 资源。
2. PageRegistry 不能伪造 Page；未绑定就必须保持 unresolved/pending。
3. `browser` 不认识 Workflow/Agent/Session。
4. Extension reload 是开发辅助，不改变生产协议。
5. public API 只能经 `src/public/*` 暴露。

## 相关文档

- `Architecture/RuntimeArchitecture.md`
- `Runtime/WorkspaceAndTab.md`
- `Runtime/BrowserSession.md`
- `Architecture/Packages.md`
