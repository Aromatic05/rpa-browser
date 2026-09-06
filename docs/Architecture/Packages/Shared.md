# `@rpa/shared` 跨端契约内核

## 定位

`@rpa/shared` 只收纳**多 runtime 必须共同理解、且任意一端都不应成为 owner** 的协议契约。它不是 `utils/common` 大桶。

当前直接依赖：无。

允许进入 shared 的内容必须满足：

1. Agent、Extension、Control 等至少两个 runtime 使用同一语义；
2. 不包含业务 authority、持久化状态或资源 ownership；
3. 不反向依赖 `workspace/control/executor/harness`；
4. 有明确协议或 identity 含义，而不是“暂时不知道放哪”。

## Public facade

```text
@rpa/shared/action
@rpa/shared/client
@rpa/shared/server
@rpa/shared/route
@rpa/shared/control
```

### `action`

`src/action/` 是 Extension ↔ Agent 的 Action 单一协议源：

- Action envelope；
- request/event catalog；
- command/reply/event 分类；
- control/workspace route classification；
- envelope/address validation；
- reply/failure/error contract。

Extension 不再维护第二份 Action 类型/catalog/classifier。`client` 与 `server` 也由同一 package 提供；client 是 browser-safe WebSocket transport，server 是 Node HTTP/WebSocket transport。产品自己的 `/rpa-start` 页面通过 server HTTP hook 由 BrowserSession 注入，不硬编码在 shared。

### `route`

`src/action/route.ts` 提供与 domain 无关的 `PrefixRouteSnapshot`：prefix 校验、最长前缀匹配与 operation 切分。WorkspaceRouter 只负责提供自己的 route definitions；shared route 不认识 Workspace。

### `control`

`src/control/protocol.ts` 定义本地 Control Eval 的 wire contract：request/response/error parser/encoder。真正执行 eval 的 runtime 仍在 executor/app composition。

## 关键不变量

- shared 不知道 WorkspaceRegistry。
- shared 不知道 Workspace aggregate。
- shared 不知道 Browser/Page/Runner/Agent session。
- shared 不实现 Action domain handler。
- shared 不提供 package 根大桶 export。

## 相关文档

- `docs/Contract/ActionProtocol.md`
- `docs/Contract/ControlEvalProtocol.md`
- `docs/Architecture/Packages.md`
