# 运行时配置

## 概述

Runner 配置归 `@rpa/shared/config`，源码位于 `packages/core/shared/src/config/`。配置由默认值、配置文件和环境变量合并为 `RunnerConfig`；应用 entrypoint 只消费结果，不重新定义配置 schema。

## 来源与优先级

1. `defaultRunnerConfig`
2. 统一数据目录派生默认值（当设置 `RPA_DATA_ROOT` 时生效）
3. 配置文件：`RUNNER_CONFIG_PATH`，设置 `RPA_DATA_ROOT` 时默认为 `<RPA_DATA_ROOT>/runner_config.json`，否则默认 `.rpa/runner_config.json`
4. 环境变量覆盖

后者覆盖前者。模型 API key、Agent auth token 等 secret 使用 secret ref 解析，不应直接持久化进普通 runner config。

## 统一数据目录（`RPA_DATA_ROOT`）

由 `@rpa/shared/config`（`packages/core/shared/src/config/data_paths.ts`）统一定义目录结构：

- 正式运行（`pnpm start` 与离线分发包）：默认使用 OS 标准用户数据目录：
  - Windows：`%LOCALAPPDATA%\RPABrowser`
  - macOS：`~/Library/Application Support/RPABrowser`
  - Linux：`${XDG_DATA_HOME:-~/.local/share}/rpa-browser`
- 开发运行（`pnpm dev` / `pnpm dev:cdp`）：默认隔离到仓库内 `.rpa-data/dev`，避免污染用户正式数据。
- 所有模式均可通过 `RPA_DATA_ROOT` 一键重定向全部数据目录，且单项环境变量（如 `RUNNER_CONFIG_PATH`、`RPA_USER_DATA_DIR`、`RPA_WORKFLOW_ROOT`）仍可局部覆盖。

当 `RPA_DATA_ROOT` 生效时，目录布局统一为：

```text
<RPA_DATA_ROOT>/
├── runner_config.json          # 非敏感配置
├── .rpa/secrets/model-api-key  # 模型 API Key（0600 私有权限）
├── profile/                    # Chromium userDataDir
├── workflows/                  # Automation / Resource 资产
├── sessions/                   # Chat / Draft / Run / Reports
├── checkpoints/task_runs.json  # TaskRun durable checkpoint
├── logs/<category>/            # 8 类运行日志
├── screenshots/                # 截图输出
└── runtime.lock/               # 产品单实例锁
```

## waitPolicy

当前默认值：

| 字段 | 默认值 |
| --- | ---: |
| `defaultTimeoutMs` | 1000 |
| `interactionTimeoutMs` | 6000 |
| `navigationTimeoutMs` | 15000 |
| `a11ySnapshotTimeoutMs` | 5000 |
| `visibleTimeoutMs` | 5000 |
| `pageReadyTimeoutMs` | 1500 |
| `candidateClickTimeoutMs` | 800 |
| `highlightBeforeActionMs` | 250 |
| `settleTimeoutMs` | 800 |

Wait policy 属于 executor/browser action 的默认预算；具体操作仍可有更窄的局部 timeout。

## retryPolicy

当前默认：

```text
enabled: false
maxAttempts: 2
backoffMs: 300
retryableErrorCodes:
  - ERR_TIMEOUT
  - ERR_NOT_INTERACTABLE
```

默认关闭自动 retry，避免把真实状态冲突/副作用失败隐藏成“多试几次就行”。

## humanPolicy

默认：

```text
enabled: true
clickDelayMsRange: 200..600
typeDelayMsRange: 20..80
scrollStepPxRange: 160..360
scrollDelayMsRange: 30..90
idleBehavior: none
```

该配置只控制交互节奏，不改变 Step/transaction 语义。

## observability

Logger 的全局级别：

```text
consoleLogLevel: warning
fileLogLevel: info
```

当前 8 个日志类别均有独立 console/file enable 与 file path：

| 类别 | console 默认 | file 默认 | 默认路径 |
| --- | --- | --- | --- |
| `action` | true | true | `.artifacts/logs/action/action-{ts}.log` |
| `record` | true | true | `.artifacts/logs/record/record-{ts}.log` |
| `trace` | false | true | `.artifacts/logs/trace/trace-{ts}.log` |
| `step` | true | true | `.artifacts/logs/step/step-{ts}.log` |
| `entity` | false | true | `.artifacts/logs/entity/entity-{ts}.log` |
| `dsl` | false | true | `.artifacts/logs/dsl/dsl-{ts}.log` |
| `infra` | true | true | `.artifacts/logs/infra/infra-{ts}.log` |
| `ext` | false | true | `.artifacts/logs/ext/ext-{ts}.log` |

其他关键字段：

```text
traceEnabled: true
traceLogArgs: false
screenshotOnError: false
```

## checkpointPolicy

Task runner durable checkpoint 默认：

```text
enabled: true
filePath: .artifacts/checkpoints/task_runs.json
flushIntervalMs: 1200
```

这里的 task-run checkpoint 与 Workflow 中的 Procedure/Recovery checkpoint 是不同概念。

## entityRules

Entity Rules 细节由 `packages/core/shared/src/config/entity_rules.ts` 的默认配置提供，供 Snapshot/semantic runtime 使用。修改相关字段时必须同时验证 Entity Rules integration。

## mcpPolicy

MCP tool visibility 由：

```text
enabledToolGroups
enableTools
disableTools
```

共同决定。

默认显式禁用：

```text
browser.read_console
browser.read_network
browser.take_screenshot
browser.mouse
```

最终 `tools/list` 与 handler map 使用同一 `resolveEnabledToolNames` 结果，不能出现“列表看不到但还能调用”的旁路。

## agent

`RunnerConfig.agent` 当前包含：

```text
model
service
governance
sessions
reports
auth
interaction
```

默认 model provider/model/baseUrl 为空，表示尚未完成首次模型配置；这不是服务故障。

关键默认：

```text
service.host: 127.0.0.1
service.port: 0          # 自动分配
service.agentPath: /agent
service.healthPath: /health
interaction: interactive
sessions.storageRoot: .artifacts/sessions
```

Model secret 使用 `apiKeyRef`，默认 `env:RPA_AGENT_API_KEY`。Agent auth token 默认 ref 为 `env:RPA_AGENT_AUTH_TOKEN`，auth 默认关闭。

## Extension 与配置

Extension 不直接加载 `RunnerConfig`。它通过 Action/Product transport 与 Agent runtime 交互；需要展示/修改用户可配置项时，必须经过明确的 product/settings contract，而不是读取 backend config 文件。

## 修改纪律

修改配置字段至少同步：

1. `packages/core/shared/src/config/config_schema.ts`
2. `packages/core/shared/src/config/defaults.ts`
3. `packages/core/shared/src/config/loader.ts`（若支持 env/file override）
4. `app/agent/tests/integration/config/`
5. 本文和相关 Runtime/Contract 文档

禁止文档声明不存在的字段，也禁止修改默认值后只改代码不改测试/文档。
