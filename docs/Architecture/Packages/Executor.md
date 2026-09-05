# `@rpa/executor` 自动化执行内核

## 定位

`@rpa/executor` 是当前最大的 runtime ownership island。它把纯语言、页面结构、语义和浏览器 primitive 组合成可运行 Automation。

直接依赖：

```text
browser
control
platform
script
semantics
snapshot
   \ | /
  executor
```

它不负责 Agent/model/product conversation；这些属于 `@rpa/harness`。

## 一级子系统

当前 `src/`：

```text
runner/      Step 执行器、run state、trace、checkpoint recovery
recording/   录制、增强、回放
runtime/     Workspace/BrowserSession/Action/MCP/service integration
dsl/         link、emit、runtime、debug bridge
snapshot/    PageSession、projection、Entity Rules runtime adapter
workflow/    artifact persistence/transaction
checkpoint/  workspace checkpoint provider adapter
script/      极小兼容/adapter 区域
public/      package facade
```

## Public facade 设计

Executor 没有 package 根 export，而是按能力拆成精确 subpath，例如：

```text
@rpa/executor/runner
@rpa/executor/steps
@rpa/executor/workspace
@rpa/executor/workflow
@rpa/executor/language
@rpa/executor/debug
@rpa/executor/recording
@rpa/executor/session
@rpa/executor/rules
@rpa/executor/projection
@rpa/executor/mcp
```

public facade 只暴露上层真正需要的符号，内部文件不是跨 package API。

## Step / Runner

`runner/` 是执行 ABI：

```text
Step queue
  -> inject resolve
  -> runtime contract
  -> executor by StepName
  -> StepResult
  -> ResultPipe / checkpoint
```

它还拥有：

- run signal：halt/suspend/continue/flush/checkpoint；
- task checkpoint store；
- recovery checkpoint selection/execution；
- trace tools；
- PageSession query adapter；
- plugin host。

详见 `Runtime/Runner.md` 与 `Contract/StepProtocol.md`。

## Runtime integration

`runtime/` 把 executor 接到真实 workspace：

```text
WorkspaceRegistry
  |- RuntimeWorkspace
  |    |- Workflow
  |    |- WorkspaceTabs
  |    |- BrowserSession
  |    |- execution coordinator
  |    |- MCP service
  |    `- Agent service binding
  `- Action dispatcher / router
```

Action control-plane 与 workspace-scoped router 分开，避免一个 giant switch 同时拥有所有 domain logic。

## DSL integration

语言纯层在 `@rpa/script`，executor `dsl/` 负责 runtime-specific 阶段：

```text
parse (script)
 -> link artifact/entity/resolve (executor)
 -> normalize/validate
 -> emit Step
 -> execute through runner
```

此外 executor 还提供 DSL debug port、credential resolving step boundary、checkpoint graph validation。

## Snapshot session integration

`executor/src/snapshot` 不是 Snapshot core 的复制，而是 runtime adapter：

- `PageSnapshotSessionStore`；
- projection baseline/diff；
- Entity Rules runtime/provider；
- annotator materialization；
- Page mutation dirty tracking。

结构事实仍由 `@rpa/snapshot` 产生，业务 QueryPlan core 仍由 `@rpa/semantics` 产生。

## Workflow

`workflow/` 是 Automation artifact 的 filesystem transaction 层：

- DSL；
- checkpoint；
- recording；
- entity rules；
- revision/CAS；
- lock；
- copy/rename/delete；
- catalog/inventory。

详见 `Contract/ArtifactContract.md`、`Runtime/Workflow.md`。

## Recording / Replay

`recording/` 把真实 browser event 规范化成 Step，并增加 snapshot resolve evidence；Replay 再通过 runner 执行，不建立第二套 executor。

详见 `Runtime/Recording.md`、`Runtime/Replay.md`。

## 未来拆包

Executor 仍然包含真实 SCC。未来可能拆出：

```text
workflow
recording
runner/operations
checkpoint
```

但只有在内部依赖已单向化时才能做。当前禁止为了目录漂亮制造 package cycle。

## 关键不变量

1. 所有真实 Automation effect 最终进入统一 execution/Step 边界。
2. Workflow/Workspace identity 明确，不靠隐式 active fallback 猜测写入目标。
3. Snapshot/semantics 不反向依赖 executor。
4. execution ownership 冲突必须拒绝，不能并发操作同一 workspace。
5. runner failure/recovery/trace 保留真实状态，不伪造成功。
6. executor 不拥有 model conversation 与 product document。

## 相关文档

- `Runtime/Runner.md`
- `Runtime/WorkspaceAndTab.md`
- `Runtime/Dsl.md`
- `Runtime/Snapshot.md`
- `Runtime/Recording.md`
- `Runtime/Workflow.md`

## 详细运行时文档

- `docs/Runtime/Runner.md`
- `docs/Runtime/BrowserSession.md`
- `docs/Runtime/WorkspaceAndTab.md`
- `docs/Runtime/Dsl.md`
- `docs/Runtime/Checkpoint.md`
- `docs/Runtime/Snapshot.md`
- `docs/Runtime/EntityRules.md`
- `docs/Runtime/Annotator.md`
- `docs/Runtime/Recording.md`
- `docs/Runtime/Replay.md`
- `docs/Runtime/Workflow.md`
