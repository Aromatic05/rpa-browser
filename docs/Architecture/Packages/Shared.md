# `@rpa/shared` 基础契约与运行时原语

## 定位

`@rpa/shared` 是 package DAG 的无领域依赖底座。它不是 `utils/common` 大桶，只允许两类内容进入：

1. 多 runtime 必须共同理解、且任意一端都不应独占 owner 的协议/transport/route contract；
2. 不携带 browser/workspace/executor/harness 业务 authority 的运行环境原语，例如 config、logging、security、storage。

当前直接依赖：无 `@rpa/*` package。

任何进入 shared 的实现都必须满足：

- 不持有 WorkspaceRegistry、Workspace、Browser/Page、Runner 或 Agent session；
- 不解释 workflow、recording、checkpoint 等业务状态机；
- 不反向依赖其它 `@rpa/*` package；
- 有明确 contract、identity、transport 或 infrastructure primitive 含义，而不是“暂时不知道放哪”。

## Public facade

```text
@rpa/shared/action
@rpa/shared/client
@rpa/shared/server
@rpa/shared/route
@rpa/shared/control
@rpa/shared/config
@rpa/shared/logging
@rpa/shared/security
@rpa/shared/storage
@rpa/shared/annotator
@rpa/shared/entity
```

## Cross-runtime contracts

### `action`

`src/action/` 是 Extension ↔ Agent 的 Action 单一协议源：

- Action envelope；
- request/event catalog；
- command/reply/event 分类；
- control/workspace route classification；
- envelope/address validation；
- reply/failure/error contract。

Extension 不维护第二份 Action 类型/catalog/classifier。`client` 与 `server` 也由同一 package 提供；client 是 browser-safe WebSocket transport，server 是 Node HTTP/WebSocket transport。产品自己的 `/rpa-start` 页面通过 server HTTP hook 由 Workspace/BrowserSession 注入，不硬编码在 shared。

### `route`

`src/action/route.ts` 提供与 domain 无关的 `PrefixRouteSnapshot`：prefix 校验、最长前缀匹配与 operation 切分。Workspace 只提供自己的 route definitions；shared route 不认识 Workspace authority。

### `control`

`src/control/protocol.ts` 定义本地 Control Eval 的 wire contract：request/response/error parser/encoder。真正执行 eval 的 runtime 仍在 executor/app composition。

### `annotator` / `entity`

`src/annotator/` 与 `src/entity/` 只定义 Extension 与后端共同理解的 Page Knowledge / Entity Rule presentation DTO：Annotator projection/draft/selection/save payload 与 Entity Rule view/selection。它们不携带 Playwright、PageSession、Workflow persistence 或 matcher implementation。

## Infrastructure primitives

### `config`

`src/config/` 负责 Runner/Agent config schema、默认值、文件/环境加载、SecretRef 结构、Entity Rules runtime 配置与 validation。配置描述策略和默认值，不执行 browser 行为。

### `logging`

`src/logging/logger.ts` 提供统一结构化 logger、console/file policy 与 JSONL 输出。业务 package 选择 log type，不各自实现日志后端。

### `security`

`src/security/` 提供 auth/capability、credential resolver、approval/security context、digest、secret ref resolver、redaction 与安全错误 contract。持久 artifact 保存引用，secret value 只在执行边界解析。

### `storage`

`src/storage/directory_lock.ts` 是目录级 lock primitive。它不解释 Workflow transaction 语义。

## 关键不变量

1. shared 不知道任何 domain authority 或业务 aggregate。
2. SecretRef 与 secret value 必须区分。
3. config validation 失败必须显式暴露，不能静默补默认掩盖非法值。
4. logging 不承担业务状态机。
5. filesystem lock primitive 不解释 Workflow 语义。
6. shared 不提供 package 根大桶 export；所有 API 经单词级 public facade 暴露。

## 相关文档

- `docs/Contract/ActionProtocol.md`
- `docs/Contract/ControlEvalProtocol.md`
- `docs/Runtime/Config.md`
- `docs/Runtime/Logging.md`
- `docs/Runtime/SecurityAndCredentials.md`
- `docs/Architecture/Packages.md`
