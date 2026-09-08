# `@rpa/service` Agent 产品与 Workspace 绑定层

## 定位

`@rpa/service` 位于 `packages/agent/service/`，拥有 Agent runtime 之上的产品/传输/单 Workspace Agent 绑定职责。它不实现 Agent loop、Debugger、Session 状态机或 Workbench document runtime；这些仍由 `@rpa/harness` 持有。

依赖方向只有：

```text
service -> workbench -> harness
service -> harness/executor/mcp/runner/script/shared/workflow/workspace
```

Harness 不反向依赖 Service。

## 一级子域

```text
product/    Task compatibility projection、Product command/event/token
  command/  Product command contract / strict parser / Controller+Workbench dispatch
  events/   ProductEvent append log / Session activity+interaction incremental projection
service/    WorkspaceAgentService、HTTP/control/security transport
  http/     JSON/auth primitive、Session/Product HTTP route adapters
binding/    WorkspaceAgentFactory adapter、Agent/Workbench wiring、Program executor/library/saver
public/     exact package facades
```

这三个子域属于同一上层 composition island：`binding -> service -> product`，并共同消费 Harness runtime/Workbench 能力。把它们留在 Harness 会导致 backend Workbench 无法独立升格 package，因此统一上移到 Service。

## Public facades

```text
@rpa/service/product
@rpa/service/runtime
@rpa/service/control
@rpa/service/security
@rpa/service/server
@rpa/service/binding
```

不存在 package 根 barrel，也不保留旧 `@rpa/harness/{product,service,workspace}` 兼容 facade。

## Product

`product/` 把 Session/Interaction/Report/Library 等 runtime 事实投影为有限的产品 contract，并处理 `agent.product` command。`product/command/` 内部按 `dispatch -> parse -> contracts` 单向组织：contract 描述允许的 Product/Workbench verb，parser 对不可信 wire payload fail-closed，dispatcher 只负责路由到 ProductController/WorkbenchFacade。它可以使用 backend Workbench facade，但不拥有 Chat/Run/Resource document state。

Product event stream 也有独立 owner：`product/events/log.ts` 只拥有 seq/log 存储，`product/events/projection.ts` 持有 per-task tracker 并把 Session activity、Interaction、Program effects、termination/report 增量投影成 ProductEvent。`ProductController` 只触发 `sync()` 并消费 event log，不再持有 event projection 状态机。

## Service transport

`service/server.ts` 只持有 HTTP server lifecycle、health/root run、统一 error mapping，并组合 `service/http/session.ts` 与 `service/http/product.ts`。`service/http/io.ts` 是唯一 JSON body/response、redaction 与 endpoint authorization primitive；两个 route adapter 不各自复制 transport policy。

`service/` 持有：

- `WorkspaceAgentService` composition；
- Agent HTTP server；
- Action control adapter；
- service security options/guard。

SessionManager、storage 与 retention 都由 `@rpa/harness/session` 暴露；Service 只组合它们。

## Workspace binding

`binding/factory.ts` 是 Service 实现 `WorkspaceAgentFactory` port 的单 Workspace composition point。它组合：

- Workspace/MCP/Runner capabilities；
- Harness Agent execution/model/library/conversation/session lifecycle；
- Program executor/library/saver；
- backend Workbench facade/run/entity/resource services；
- Product controller 与 Agent service。

Factory 只 wiring，不新增 domain state machine。

## 关键不变量

1. Service 可以依赖 Harness；Harness 不依赖 Service。
2. Service 不持有 Playwright Page/Locator，只消费 Workspace/Executor/Runner ports。
3. Product projection 不泄露 raw tool args、selector、credential 或内部 execution payload。
4. Binding factory 只实现 Workspace 注入的 Agent binding port，不取得 Workspace registry ownership。
5. backend Workbench 的 document/runtime state 由 `@rpa/workbench` 持有；Service 只组合其公开 facade。
