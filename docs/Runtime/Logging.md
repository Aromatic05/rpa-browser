# 日志与观测

## 概述

统一 logger 归 `@rpa/shared/logging`，实现位于 `packages/core/shared/src/logging/logger.ts`。它负责日志类别、console/file policy 与 JSONL 输出；业务 package 只通过 `getLogger(type)` 使用，不各自实现日志后端。

## LogType

当前固定 8 类：

```text
action
record
trace
step
entity
dsl
infra
ext
```

典型 ownership：

- `action`：Action dispatch、workspace/browser session 业务事件。
- `record`：Recording pipeline 与 enhancement。
- `trace`：原子 browser trace / tool trace。
- `step`：Step/checkpoint/replay execution。
- `entity`：Entity Rules / semantic 相关诊断。
- `dsl`：DSL parse/link/validate/runtime。
- `infra`：Browser/CDP/Extension reload、Agent infra lifecycle。
- `ext`：Extension 侧批量转发回 backend 的日志。

新增类别必须更新 `LogType`、RunnerConfig observability schema/default 与本文。

## Level

```text
debug
info
warning
error
```

Console 与 file 使用独立全局最低级别：

```text
observability.consoleLogLevel
observability.fileLogLevel
```

每个 LogType 再有独立的 `consoleEnabled/fileEnabled/filePath`。

## 默认输出

当前默认：

- console：`action`、`record`、`step`、`infra` 开启；其余关闭。
- file：8 类全部开启。
- console 最低级别：`warning`。
- file 最低级别：`info`。

详细默认路径见 `Runtime/Config.md`。

## JSONL

File logger 每行：

```json
{"ts":1710000000000,"type":"action","level":"warning","message":["..."]}
```

`resolveLogPath` 支持 `{ts}`；模板未包含 `{ts}` 时会在扩展名前追加本次进程 run id。

## 关键诊断链路

### Action / workspace

优先看 `action`：

- control/workspace route failure
- browser session start/stop
- workspace lifecycle
- WS/action transport failure

### DSL / Step / Trace

执行失败按层向下排：

```text
dsl diagnostic
  -> step failure
  -> trace/browser primitive failure
```

不要只看最后一个 `ERR_*`，应找到第一处语义失败或真实 side effect failure。

### Recording

`record` 覆盖：

- start/stop
- normalized step insertion
- target binding
- select/fill choice handling
- snapshot enhancement
- persistence pipeline

### Browser / Extension infra

`infra` 用于：

- CDP launcher
- BrowserContext lifecycle
- Extension dev reload
- Agent infrastructure lifecycle

`ext` 用于 Extension 侧通过 `log.ext` Action 汇入 backend 的日志；它不是直接共享一个 filesystem logger 实例。

## 敏感信息

日志不得保存：

- API key / bearer token / credential plaintext
- 原始敏感 input value
- 未经 sanitization 的 Agent tool payload

Agent/Harness 的 redaction 与 logger 是两层边界：调用 logger 前仍应避免构造包含 secret 的业务对象。

## 实现约束

- production code 不用裸 `console.log` 替代分类 logger。
- 事件名保持稳定，方便 grep/自动诊断。
- 错误事件应包含必要 identity（workspaceName/tabName/runId/stepId 等），但不泄漏内部 secret。
- `infra` error file path 使用同步 append 以尽量保留进程级 fatal 诊断；其他类别使用复用 WriteStream。

## 相关实现

- `packages/core/shared/src/logging/logger.ts`
- `packages/core/shared/src/config/defaults.ts`
- `packages/agent/executor/src/runtime/trace/`
- `packages/agent/runner/src/task/run_steps.ts`
- `packages/agent/authoring/src/recording/`
- `packages/agent/workspace/src/browser/`
