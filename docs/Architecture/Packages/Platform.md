# `@rpa/platform` 平台基础设施

## 定位

`@rpa/platform` 是 package DAG 的基础层，提供运行环境相关但不带业务语义的能力：

```text
config
logging
security
storage
```

它不依赖其它 `@rpa/*` package。

## Public facade

```text
@rpa/platform/config
@rpa/platform/logging
@rpa/platform/security
@rpa/platform/storage
```

## Config

`src/config/` 负责：

- `RunnerConfig` / Agent config schema；
- 默认值；
- 文件/环境加载；
- SecretRef 解析前的结构；
- Entity Rules runtime 配置；
- 配置 validation。

原则：配置层描述策略和默认值，但不执行 browser 行为。

当前默认配置细节以 `Runtime/Config.md` 为准。

## Logging

`src/logging/logger.ts` 提供统一 Logger：

```text
action | record | trace | step | entity | dsl | infra | ext
```

支持：

- console/file 独立开关；
- level threshold；
- JSONL 文件；
- `{ts}` run id 路径展开。

业务模块只能选择 log type 并写结构化信息，不应该重新造日志框架。

## Security

`src/security/` 包含：

- auth/capability contract；
- credential resolver；
- approval/security context；
- digest；
- secret ref resolver；
- redaction；
- 安全错误类型。

Credential 的核心边界是：**持久 artifact 保存引用，最终值只在执行边界解析**。Agent/Trace/Product 输出必须经过 redaction/sanitization，不把 secret 重新提升成业务状态。

## Storage

`src/storage/directory_lock.ts` 提供目录级 lock primitive。Workflow 有自己的更高层 transaction 协议，但底层 filesystem ownership primitive 属于 platform。

## 关键不变量

1. `platform` 不依赖 executor/harness/browser domain。
2. SecretRef 与 secret value 必须区分。
3. logging 不承担业务状态机。
4. config validation 失败必须显式暴露，不能静默补默认掩盖非法值。
5. filesystem lock primitive 不自行解释 Workflow 语义。

## 相关文档

- `Runtime/Config.md`
- `Runtime/Logging.md`
- `Runtime/SecurityAndCredentials.md`
