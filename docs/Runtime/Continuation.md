# Program Continuation Image 与跨进程恢复

## 定位

Retained DSL debugger 的版本化、JSON-safe execution image contract 由 `packages/agent/harness/src/execution/debug/contracts/` 定义，`packages/agent/harness/src/execution/debug/runtime/` 负责 materialize/parse/live execution；`packages/agent/harness/src/execution/continuation/` 负责在下一进程/Session resume 时校验 live World、rehydrate 同一语义执行，并封装 Workspace-level continuation image。

它不是简单保存 DSL cursor。


Debug contract 层内部：`execution/debug/contracts/state.ts` 定义 pause / execution-savepoint 状态，`execution/debug/contracts/image.ts` 定义 JSON-safe durable image 与 export result，`execution/debug/contracts/execution.ts` 定义 live session API；`execution/debug/runtime/image.ts` 只负责 strict parser/round-trip。`execution/continuation/index.ts` 只在这些 Debug contracts/runtime capability 之上做 rehydrate orchestration，因此源码方向保持 `continuation -> debug`，Debug 不反向认识 Continuation。

## ProgramExecutionImage

Schema：

```text
rpa.program-execution-image / version 1
```

包含：

```text
mainSource
debug controller options
active pause:
  continuationId
  location
  scope
  frames
  statement/effect
  pinned WorldView
  rollback/savepoint ids
journal
transaction
recovery attempts
execution savepoints + provenance
value provenance
statement history
program views
```

这些内容足以恢复 retained debugger，而不仅是“第 N 步”。

## WorkspaceContinuationImage

Workspace-level envelope：

```text
schema: rpa.workspace-continuation
version: 1
workspaceName
program {source,input}
execution: ProgramExecutionImage
runtime: CheckpointRuntimeSnapshotImage
```

其中 runtime snapshot 冻结 Procedure/Recovery/resolve/Entity Rules execution closure，避免恢复时重新读取已经改变的 artifact 产生另一段程序。

## Parser discipline

`parseWorkspaceContinuationImage`：

- schema/version 必须完全匹配；
- 顶层字段 exact，unknown field 拒绝；
- workspaceName 非空；
- program source/string/input record；
- nested Program/Checkpoint image 分别通过自己的 parser；
- program input 必须能 JSON round-trip。

失败 code：

```text
ERR_CONTINUATION_INVALID
ERR_CONTINUATION_UNSUPPORTED
ERR_CONTINUATION_WORLD_CONFLICT
```

## JSON-safe boundary

Session persistence 把 continuation 当 opaque JSON-safe image。

禁止持久：

- Playwright Page/Locator；
- function/closure；
- live Map/Set object identity；
- raw process-local handles。

Image export/parse 会显式检查 serializability，而不是依赖 storage 写失败后才发现。

## Restore sequence

典型恢复：

```text
SessionManager loads opaque image
 -> workspace ContinuationRestorer parses schema
 -> verify workspace identity
 -> materialize frozen runtime closure
 -> pin current live WorldView
 -> compare pause World descriptor
 -> rehydrate debug execution/session
 -> expose same semantic pause
 -> Session becomes resumable
```

如果 live World 已不同：

```text
ERR_CONTINUATION_WORLD_CONFLICT
```

不会在另一页面上继续执行旧 effect。

## Pause capability

Image 保存原 pause/continuation语义，但恢复后 runtime 可以生成新的 process-local handle。调用方只通过 restorer 返回的新 retained execution继续，不直接信任旧内存对象。

## Session restart policy

Agent Session restart：

- 有合法 continuation image且 restorer 成功 -> paused/resumable；
- image invalid/unsupported/world conflict -> 不假装恢复；
- 旧 running 没有 durable continuation -> interrupted terminal。

这与“服务重启后把所有 running 再标 running”相反。

## Frozen closure

恢复必须使用 image 内 runtime snapshot，而不是从 Workflow 磁盘重新发现依赖：

```text
active run source/recovery/page knowledge = run-start frozen closure
```

后续用户修改 artifact 只影响下一次新 Run/Session。

## 与 Task checkpoint 区别

```text
Task checkpoint
  runId/status/cursor/ack seq
  -> runner stream progress

Program continuation image
  scope/frames/world/transaction/journal/provenance/runtime closure
  -> retained semantic execution
```

两者不能互相替代。

## 关键不变量

1. continuation 是版本化 image，不是任意 JSON dump。
2. nested image schema 全部严格解析。
3. restore 前验证 live World。
4. frozen runtime closure 随 image 恢复。
5. process-local object 不进入 image。
6. 无 continuation 的旧 running Session 不能伪恢复。

## 相关文档

- `Runtime/Debugger.md`
- `Runtime/WorldView.md`
- `Runtime/AgentSession.md`
- `Runtime/Checkpoint.md`
