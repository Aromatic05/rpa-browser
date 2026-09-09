# Workbench 后端文档模型与服务

## 定位

Workbench 后端由 `@rpa/workbench` 持有，位于 `packages/agent/workbench/src/`。它不是 Extension UI 的别名，而是产品级 document/service domain：

```text
workbench/
├── chat/
├── program/
├── resource/
├── run/
├── entity/
├── presentation/
├── authoring/
└── facade/
```

它把 Session、Workflow artifact、retained debugger 和 semantic Entity 投影成稳定的产品对象。Extension 通过 `agent.product` 的 Workbench verbs 消费这些对象，不直接读 Harness 内部结构。

## WorkbenchSnapshot

Facade 顶层 snapshot：

```ts
{
  workspace
  modelConfigured
  defaultChatId?
  chats[] // {chatId,title,updatedAt,lastSeq}
  programs[]
  openPrograms[]
  activeTurns[]
  runs[]  // active / non-terminal AutomationRun detail only
  connection: 'connected'
}
```

Snapshot 是一次有界产品投影，不包含：

- raw model conversation；
- selector/node id；
- raw tool args/result；
- Playwright object；
- credential；
- debugger internal maps。

Chat document 刷新按 summary `lastSeq` 判断 freshness：未增长不请求 Chat；连续增长调用 `chatEvents(chatId, afterSeq)` 获取 bounded、sanitized current-view upsert；出现 retained seq gap、branch structural change、client-ahead 或过大 tail 时返回 `reset_required`，Extension 再执行一次 authoritative `chatGet`。raw durable `ChatEvent` 不跨 `agent.product` boundary。

## Chat Document

Chat 是 event-sourced persistent document。

### Identity

```text
Chat
  |- active branch
  |- Branch A
  |    |- Turn 1 -> Agent Session S1
  |    `- Turn 2 -> Agent Session S2
  `- Branch B
```

Chat identity、Branch identity、Turn identity、Agent Session identity 分开。

### Durable event log

`chat/storage.ts` 保存每个 Chat 的有序 immutable event log：

- filesystem 实现使用临时文件 + rename 原子替换；
- append 以 `seq` 去重；
- load 按 seq 排序；
- prune 永远保留 seq=1 的 `chat_created`；
- corrupt/invalid JSON 与非 `ENOENT` I/O error 以 `ERR_CHAT_STORAGE` fail-closed，不作为空 Chat 加载，也不能被后续 append 静默覆盖；
- Repository 先验证 candidate projection，再完成 durable append/prune/delete，最后才更新 in-memory log/cache；storage failure 不得推进 sequence 或制造只存在于当前进程的半提交。

Repository 的 in-memory log 是 projection source；storage 是 durability port。

### Chat event/block

主要 block：

```text
user_message
user_amendment
assistant_message
thinking
tool_call
tool_output
browser_action
program_change
interaction
system_notice
```

Assistant message 有一个稳定 `blockId`，streaming 通过 start/delta/finish 更新同一 block，不生成碎片消息。

### Active-turn amendment

运行中的 Agent turn 可以接收 text-only amendment。它不是新的 Chat turn，也不是把历史 transcript 重新拼进 prompt；Workbench 通过 `chatAmend` 定位当前 Chat 的 live Session，调用 `SessionManager.amend()`，最终进入 Pi `AgentSession.steer()`。只有 `pending_model / thinking / tool_running / responding` 这类真实 running 阶段允许 amendment；paused、HITL waiting、resuming/stopping 或 terminal 状态都拒绝。

被接受的 amendment 作为 `user_amendment_added` immutable event 写入原 Branch/Turn，并投影成 durable `user_amendment` block，因此 backend 重建后仍属于同一个 turn。Composer 的主动作槽位在 running 时始终保持 Stop；amendment 使用紧邻主槽位的独立 symbol action，Enter 在可 amend 状态下走同一 steer 路径。附件不参与 amendment，避免把未送入 Pi 的 attachment 伪装成已提交上下文。

### Branch

Branch 创建时：

1. Workbench 确认当前 Chat 没有 active Agent/Build turn；
2. native `AgentConversationStore` fork 到新 conversation identity；
3. Chat event log 创建 branch；
4. prefix turns/blocks 复制到新 branch projection。

因此 UI 分支和模型 conversation 分支同步，不用把 sanitized transcript 重新塞给模型。

### Restart recovery

Workbench 启动时会调用 `recoverInterruptedUnboundAssistants()`：没有 Session owner 的 streaming assistant block 被标记 failed，而不是永久显示“生成中”。

有 Session link 的 turn 则通过 SessionManager authoritative state reconciliation 收尾。

## Composer input lifecycle

Composer 文本与 attachment draft 按 `chatId + mode` 隔离，tab/mode/collapse/overlay/streaming 更新都不会重建 textarea 或丢失当前输入。空 Composer 的 `ArrowUp` 恢复该 Chat/mode 最近一次成功提交的文本；Agent mode 在本地 history 为空时会从 durable Chat 的最近 `user_message` / `user_amendment` 恢复，因此重新 mount 后仍能取回最近输入，而不是依赖 DOM history。

提交使用 compare-and-clear 语义，而不是“请求完成就清空整个 draft”：Agent 成功回包只移除本次提交的文本和 attachment ids，请求期间新输入或新 attachment 原样保留；失败时保留现有 Chat projection、文本和附件并显示 Composer error。Build prompt 也只在 `buildCommit` 成功后按相同 source identity 条件清空，`buildPropose` / `buildCommit` failure 或 stale-discard 都保留用户 prompt 供修改/重试。

## Program Document

`workbench/program` 是 Script editor 的后端文档服务。

状态：

```text
persisted DSL @ revision A
  -> open
ProgramDocument
  -> updateDraft
source dirty
  -> validate
  -> save(expected=A)
persisted DSL @ revision B
```

ProgramDocument 记录：

```text
documentId
workflowName
programName
persistedRevision
draftSource
dirty
diagnostics
saveConflict
lifecycle
```

### Validation

验证同时包含：

- DSL parse/link/normalize/validate；
- resolve bundle；
- Entity Rules；
- nested checkpoint graph。

### CAS

默认 Save 使用打开文档时的 `persistedRevision`。如果文件已被用户/另一个 Agent 修改，Workflow 返回 conflict，文档保留 dirty buffer 并显示 actual revision；绝不静默覆盖。


### Durable draft

Program dirty buffer 是 Workbench document state，不是已提交 Workflow artifact。首笔 `updateDraft` 会把版本化 draft 原子写入 Workspace 的 Workbench data directory，并同时保存原始 `persistedRevision`、`persistedSource` 与 resolve sidecar。backend/service 重建后 `open` 恢复这份 exact draft 和原 CAS base；不会因为磁盘 DSL 已经变化而静默 rebase。

`save` 成功、`reload` 或显式 discard close 会删除 durable draft；validation failure 与 CAS conflict 都保留它。因此进程重启不会把尚未提交的 Script 修改变回 persisted source。


未命名 Script 是独立的一等 Workbench draft，而不是一个名为 `Untitled` 的 Workflow artifact。它通过 `programDraftGet / programDraftUpdate / programDraftDiscard` 持久化到同一 Workspace Workbench data directory；第一笔非空编辑立即形成 durable draft。Extension mount 会异步恢复该 draft，但使用文档对象 identity 防止迟到的 hydrate 覆盖用户已经输入或已经打开的 named Automation。连续输入在 transport adapter 内串行提交，避免旧请求晚到覆盖新 source；Save-as 成功后等待此前 draft writes 收敛，再清除 Untitled draft。

### Close

Dirty Program 没有 `discardChanges=true` 时拒绝关闭。

## Durable Run history

每个正式 Run 的 frozen launch spec（Automation identity/revision、exact source、input、breakpoints）与 ordered Run event log 持久化在 Workspace Workbench data directory。新的 backend/service 从 event log 重新 reducer 出 `AutomationRun`，因此 history reopen 保留 Program tree、current/source/action、output/failure 与 revision，而不是由前端缓存重建。

两类 storage 的 authority 不对称：event log 决定 Run history 是否存在，frozen launch spec 只提供 Restart provenance。service reconstruction 遇到没有任何 event history 的 launch-only record，会把它视为“写 launch 后、`run_started` 前崩溃”的 orphan 并清理，同时释放该 runId；反过来 event-only history 必须保留，只把 Restart capability 标成 unavailable。这个 crash-orphan cleanup 不等同于 retention，不能借此自动删除已有 Run history。

Workbench snapshot 只携带 Run service 中的 active/non-terminal detail，不把 terminal history 放进高频 heartbeat；历史索引通过 bounded/paged `runHistory({limit,cursor})` 按需读取，打开历史详情继续使用 `runGet(runId)`。Extension 初始 load 会从 active projection rebind Formal Run；已绑定 non-terminal Run 若随后从 active snapshot 消失，则独立 `runGet` 收敛 terminal detail，并用 request generation 防旧 detail 覆盖后来重新出现的 active projection。backend restart 时无法恢复 live retained execution 的非终态 Run 会追加 `RUN_RUNTIME_INTERRUPTED` failure，禁止继续显示为 running；若 frozen launch spec 完整，历史 Run 的 Restart 仍从原 source/input/breakpoints 创建新 runId，绝不重新读取已变化的 saved Automation。

## Resource Document

Workbench Resource 后端当前直接编辑三种 artifact：

```text
procedure
recovery
page_knowledge
```

### Procedure / Recovery

若 checkpoint 有 `body.dsl`：

```text
edit.kind = dsl_source
```

可进入同一 DSL Source Editor、validate、CAS save。


Procedure / Recovery 的 dirty `body.dsl` 使用同一 Workbench draft persistence 语义：draft 与 committed checkpoint artifact 分离，并持久化原 revision/source/resolve sidecar。重启后恢复旧 CAS base；外部 artifact 改动会得到显式 conflict，不能覆盖或丢弃本地 draft。成功 Save、Reload、或 discard close 才清除 draft。Page Knowledge 仍由 Annotate 持有 authoring state，不伪装成 source draft。

若没有 DSL body：

```text
edit.kind = teach_required
```

必须 Teach again，不能把 legacy action model 假装成文本 DSL。

### Page Knowledge

Page Knowledge：

```text
edit.kind = annotate_required
```

只通过 Annotate 编辑。Workbench 不把内部 YAML/JSON 暴露为默认文本编辑器。

### Rename/refactor

Resource rename 不只是目录改名。`refactorResourceName` 会同步修改持久引用，并使用 revision/CAS 检测并发冲突。已打开且 dirty 的同名 Resource 会阻止 rename。

## AutomationRun

Run 是独立于 Agent Session 的正式 Automation execution object。

状态：

```text
queued -> running
running -> paused -> running
running -> waiting_for_user -> running
running -> stopping -> stopped
running/paused -> completed | failed | stopped
```

Run 持有：

- pinned Automation revision；
- inputs；
- frozen dependency provenance；
- current Program location/call stack/loop；
- Program tree；
- semantic Entity/BrowserAction；
- HITL/recovery；
- output/failure；
- explicit control capabilities。

### Event model

Run 由 `RunEvent[]` reducer 构造，重要 event：

```text
run_started
statement_started / statement_finished
program_observed
browser_action_started / browser_action_finished
iteration_changed
interaction_requested / interaction_resolved
recovery_started / recovery_finished
run_paused / run_resumed
run_stop_requested
run_completed / run_failed / run_stopped
```

UI 只能从这些事实投影状态，不造百分比进度。

### Saved/Frozen run

`runStart` 加载一个已保存 Automation，并验证 expected revision；`runStartSource` 直接冻结当前 unsaved Script buffer。

正式 Run 执行的是**启动时冻结的 source/revision**。后续 Save 不影响活动 Run。

### Pause / stepping

Runtime phase：

```text
prepared | running | paused | terminal
```

- pause 请求先传给真实 debugger session；
- 只有 debugger 返回 concrete pause 才投影 paused；
- Step Into/Over/Out 只允许 statement pause；
- barrier Continue 使用 `crossBarrier`；
- Restart 创建新的 runId，旧 Run 保持终态历史。

## Entity service

Workbench EntityRef 是 opaque presentation identity：

```text
entityId
label
kind
pageOrTab?
revealTarget?
resolvable
```

`revealTarget` 只用于 hover/reveal。Workbench Entity service 只把 opaque handle 映射回内部 semantic key；它不持有 Page/Locator。后端按明确 ownership 链重新解析目标：

```text
EntityRef / opaque revealTarget
 -> Workbench: semantic key lookup
 -> Workspace: target tab selection / activation
 -> Executor: PageSession + Entity Rules
 -> canonical entity root
 -> canonical locator
 -> hover / optional scroll + highlight
```

Hover 不切 tab，也不会为了后台 hover 去 bind Page；Reveal 可以激活目标 tab。找不到时返回 stale/unresolved/ambiguous，不用旧 selector fallback。

## Build authoring

Build 不是普通 Agent task 的同义词。Build service 接受：

```text
current source
+ user instruction
+ read-only tools/knowledge
 -> proposed source
 -> validate
 -> proposal
```

Proposal 必须显式 commit/discard。Commit 前仍需检查当前 editor source/CAS，避免异步 proposal 覆盖用户的新编辑。

## Facade

`workbench/facade/service.ts` 是后端产品 composition：

- 订阅 Session activity；
- 把 assistant/thinking/tool/browser action 写入 Chat；
- 创建/管理 Chat、Program、Resource、Run、Build、Entity service；
- 将这些服务收敛成一个 `WorkbenchFacade`。

Facade 是协调层，不应该重新实现 DSL/runner/browser 逻辑。

## Workbench 与 legacy Product Task

仓库仍保留 `packages/agent/service/src/product/` 的 Task projection 兼容层。两者不是同一个 domain：

```text
Product Task projection   兼容 task-centric API
Workbench                 当前 document-centric 产品模型
```

新能力应优先进入 Workbench service；legacy Task stream 不应重新把 typed Chat/Run 降级成 raw timeline。

## 关键不变量

1. Chat、Session、Run、Program Document 是不同 identity/lifecycle。
2. Chat 的 model history 来自 native conversation，不来自 UI transcript。
3. Program/Resource save 使用 revision CAS。
   Dirty Program、Procedure/Recovery 与 Untitled Script source 使用 Workspace filesystem draft storage；跨 backend reconstruction 恢复时保留原 persisted revision/source，因此外部 artifact 更新只能形成可见 conflict，不能覆盖用户 draft。
4. Run 使用 frozen source/revision。
5. Run pause 由真实 debugger acknowledgement 决定。
6. EntityRef 不暴露 physical selector/ref。
7. Workbench facade 只组合，不绕过 executor。
8. 正式 composition 的 Run event log + frozen launch spec 使用 filesystem `dataDir` 持久化；未提供 `dataDir` 时才是 in-memory fallback。backend restart 的非终态 Run 必须 truthful terminalize，不能伪恢复 live execution。

## 测试入口

```text
packages/agent/workbench/src/**/*.test.ts
packages/extension/workbench/src/shell/__tests__/workbench.test.ts
packages/extension/workbench/src/pages/__tests__/chat.test.ts
packages/extension/workbench/src/pages/__tests__/run.test.ts
packages/extension/workbench/src/pages/__tests__/resource.test.ts
```
