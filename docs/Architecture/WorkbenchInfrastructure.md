# Browser Automation Workbench 基础设施现状

Status: Current-source audit. 本文描述当前已经落地的 Workbench infrastructure 与仍存在的明确缺口。产品交互 authority 见 `AgentProductInteraction.md` / `AgentProductUI.md`，package ownership 见 `Packages.md`。
实现级状态机与 contract 不在本文重复：后端见 `../Runtime/Workbench.md`，前端见 `WorkbenchFrontend.md`，前后端命令见 `../Contract/WorkbenchProtocol.md`。

## 1. 当前总体状态

Workbench 已不再是“未来要做的 UI 壳”。当前实现已经形成完整的 document/workbench 主干：

```text
persistent Chat
+ Script/Resource source editor
+ Tree-sitter language service
+ typed Workbench facade
+ Formal Automation Run service
+ HITL / debugger controls
+ Resource authoring / rename / CAS
+ Entity reveal
+ Quick Open / Settings / keybindings
+ real Extension product shell
```

当前主要工程问题已经从“有没有这些能力”变成：

1. package 继续拆分与依赖收敛；
2. Run history retention / provenance policy 进一步产品化；
3. 更深的 structural editing / transaction debugger；
4. Extension app 内 `content <-> product` 循环继续解开；
5. Workbench-native Run history 的 retention / cleanup policy。

## 2. Backend ownership

Workbench backend 由 canonical package `@rpa/workbench` 持有，当前内部边界：

```text
packages/agent/workbench/src/
├── facade/        # WorkbenchFacade 聚合 API
├── chat/          # persistent Chat document / event log / branch
├── program/       # Script document / draft / validate / save CAS
├── resource/      # Procedure/Recovery/Page Knowledge/other resources
├── run/           # AutomationRun projection/coordinator/runtime service
├── entity/        # reveal/highlight contract
├── authoring/     # Teach/Annotate authoring bridge
└── presentation/  # semantic action/value/entity projection
```

Frontend UI 已独立为：

```text
packages/extension/workbench/src/
├── contracts/
├── ui/
├── shell/
├── editor/
└── pages/
```

Backend `@rpa/workbench` 与 frontend `@rpa/ex-workbench` 是两个独立 package/runtime domain，通过 Service/Product transport contract 协作，不建立 package 互依。

## 3. WorkbenchFacade

`packages/agent/workbench/src/facade/contracts.ts` 已提供 typed facade，主要能力包括：

### Chat

```text
chatOpen/create/rename/archive/get
chatAppendUser
chatBranch / chatSelectBranch
chatEditUser
chatRegenerate
pauseTurn / resumeTurn / stopTurn
```

### Build / Program

```text
buildPropose / buildCommit / buildDiscard
programList/open/create/updateDraft/validate/validateSource/save/reload/close
```

### Run

```text
runStart
runStartSource
runGet / runEvents
runPause / runResume
runStepInto / runStepOver / runStepOut
runRestart / runStop
```

### Resource / Entity

```text
resourceList/open/read/updateDraft/validate/save/rename/reload/close
entityReveal
```

UI 不应 deep-import backend Workbench/Harness internal；通过 facade/product transport 获取 sanitized contracts。

## 4. Document model

当前 Workbench document model 已落地：

```text
Script     pinned core document
Chat       pinned core document
Run        on-demand document
Resource   on-demand document
```

Resource kind：

```text
procedure
recovery
page_knowledge
demonstration
automation
```

能力：

- pinned core documents 永远存在；
- Run/Resource 可打开、关闭、pin；
- MRU activation；
- drag reorder；
- tab preferences persistence；
- dirty Script/Resource close guard；
- Close Others；
- Run tab close 只关 view，不停止 runtime；
- resource rename 时 document identity 与 tab preference 同步迁移。

实现：`packages/extension/workbench/src/shell/documents.ts`。

## 5. Persistent Chat

Persistent Chat 已落地，不再把“一次 Agent Session”当完整 Chat document。

Backend：`packages/agent/workbench/src/chat/`。

当前能力：

- event-sourced Chat log；
- monotonic sequence；
- filesystem / in-memory storage；
- 多 turn；
- branch / branch select；
- edit user turn；
- regenerate；
- rename/archive/prune；
- text/image attachment；
- assistant start/delta/finish；
- thinking/tool-call/tool-output semantic blocks；
- BrowserAction / ProgramChange / HITL projection；
- Chat projection 不回放成 model context；model conversation 保持结构化 Pi conversation。

产品 projection 不暴露 raw tool args、selector、transport id 或隐藏 reasoning。

## 6. Script / Program document

Program document service 已落地：`packages/agent/workbench/src/program/`。

能力：

```text
open/create
update in-memory draft
validate
validate arbitrary unsaved source
save with persisted revision CAS
reload
close/discard
```

关键语义：

- editor buffer 是当前工作 source；
- dirty source 不会自动覆盖 persisted DSL；
- Run 可以冻结当前 unsaved buffer；
- Build proposal 基于 source CAS，不能覆盖用户已经继续编辑的新 source；
- Save 才持久化；
- conflict 保持用户 draft，不伪造成功。

## 7. Source editor / Language Service

Script/Procedure/Recovery 共用 persistent CodeMirror SourceEditor：

`packages/extension/workbench/src/shell/sourceEditor.ts`

已具备：

- persistent editor identity；
- undo/redo；
- multi-cursor；
- Find/Replace；
- diagnostics；
- Problems；
- Outline；
- breadcrumbs；
- folding；
- semantic completion；
- Go to Definition；
- Find References；
- Rename；
- Ctrl/Cmd+Click definition；
- remappable editor/debug keybindings；
- streaming/tab switch/collapse/overlay 后保持 cursor/selection/scroll/focus。

Tree-sitter language service 已存在：

```text
packages/extension/workbench/src/editor/
```

`LanguageSnapshot` 当前公开：

```text
diagnostics
symbols
folds
definitionAt
referencesAt
renameAt
selectionRangesAt
breadcrumbsAt
completionsAt
```

执行语义仍以 compiler pipeline 为 authority；Tree-sitter 负责 editor CST/language interaction，不建立第二套执行语义。

## 8. Resource documents

Resource backend：`packages/agent/workbench/src/resource/`。

当前能力：

- list/open/read；
- DSL-backed Procedure/Recovery source draft；
- validate/save/reload；
- CAS conflict；
- rename + persisted reference refactor；
- dirty close decision；
- Page Knowledge 保持 typed/Annotate authoring，不伪装成 JSON text editor；
- Demonstration Replay；
- Teach / Annotate authoring operation；
- source resource 复用 Script Language Service。

Quick Open 已替代旧 Library page；资源以 document 打开。

## 9. Formal Automation Run

Formal Run service 已落地：`packages/agent/workbench/src/run/`。

`AutomationRun` 当前包含：

```text
runId
Automation identity + frozen revision
input
status
time
location / callStack / loops / true progress
Program tree + current node
EntityRef / semantic BrowserAction
output
HITL
Recovery state
failure / pause
frozen dependency provenance
capability-driven controls
eventSequence
```

Run event model包括：

```text
run_started
statement_started / finished
program_observed
browser_action_started / finished
iteration_changed
interaction_requested / resolved
recovery_started / finished
run_paused / resumed / stop_requested
run_completed / failed / stopped
```

### Runtime controls

当前 Saved/Frozen Automation Run 支持：

- start saved revision；
- start exact unsaved source revision；
- pause；
- continue/resume；
- Step Into / Over / Out；
- stop；
- restart 为**新 runId**，不会重写旧 terminal run；
- breakpoint/conditional breakpoint；
- commit barrier 通过明确 Continue crossing；
- source location -> Script navigation；
- Program tree / node-link overview；
- multiple Run compare。

UI 只显示 backend capability 标记为 supported 的控制项。

### 当前 durability 限制

Workbench-native `AutomationRun` 已有独立 filesystem durability：ordered Run event log 与 frozen launch spec 都按 Workspace 写入 Workbench data directory；新 service/coordinator 从 event log 重新 reducer 出历史 Run，并从 frozen launch spec 支持 historical Restart。正式 Agent composition 总是提供 `dataDir`；未提供 `dataDir` 时才退化为 in-memory storage，主要用于 embedded/test composition。

backend restart 无法继续持有旧进程的 live debugger execution，因此任何 durable 非终态 Run 都会追加 `RUN_RUNTIME_INTERRUPTED` failure 后再作为历史读取，禁止继续伪装 running。

因此：

- **live Run runtime/projection：Ready**
- **跨进程 durable Workbench Run history + frozen Restart provenance：Ready**
- **Run history retention / cleanup policy：Partial**

当前缺口不是 event/history storage 本体，而是 max-age/max-count/cleanup 等 retention policy 尚未形成明确产品 contract。

## 10. Composer

Shared Composer 当前有三个 mode：

```text
Agent
Build
Run
```

- Agent：append 到当前 persistent Chat。
- Build：对当前 Script draft 提出/提交 source proposal。
- Run：冻结当前 Script buffer 或启动已保存 Automation。

Composer draft 与 attachment 在 mode/tab/collapse/streaming 变化中保持；大文本 paste 会转换为 attachment，支持 text/image drop，拒绝不支持的 binary attachment。

模型未配置时 Agent/Build 明确进入 first-run setup state；Run 不依赖重新调用模型，因此不被 model setup 阻断。

## 11. Semantic presentation / Entity bridge

`packages/agent/workbench/src/presentation/` 已把低层执行事件投影成 product semantic action/value/entity。

Chat/Run 共用 EntityRef 思路：

- opaque business identity；
- human-readable label；
- optional page/tab context；
- reveal target；
- resolvability。

`entityReveal` 支持 hover highlight / explicit reveal；点击 Entity chip 不直接执行业务 action。

Tool renderer registry 位于 `packages/extension/workbench/src/pages/toolRenderers.ts`，不同 tool family 使用不同 renderer class，不直接 JSON dump。

## 12. HITL / state machine

Chat 与 Run 都消费明确状态机，不通过“Working…”假状态遮盖 runtime。

Chat turn UI 区分：

```text
pending
thinking
tool
responding
waiting_for_user
paused / stopping / terminal
```

HITL 支持：

```text
approval
clarification
recovery_decision
takeover / return-control
```

interaction 使用 opaque token/revision；stale token 只触发 authoritative refresh，不自动重试旧决定。

trust boundary 现在按 rendering authority 分层：ordinary content Workbench 只消费 sanitized projection；credential entry 永远不在 page-side capability graph。Approval / Recovery 的最终高风险语义与决定控件只在 extension-owned trusted confirmation surface 重新读取 authoritative interaction 后渲染，普通 content 只显示 generic confirmation。real-user mutation 还经过 user-activation authority gate，因此 page script 的 synthetic click/input/keyboard 不能驱动 privileged command。

## 13. Product shell

当前 Extension Workbench shell 已具备：

- right-docked panel；
- resize：360..820，默认 520；
- collapse / launcher；
- pinned Script + Chat；
- horizontal tab scroll；
- MRU switch；
- context menu；
- Quick Open / Command Palette；
- Settings overlay；
- keybinding override/conflict detection；
- browser-reserved shortcut fail-closed ownership；
- developer surface；
- reconnect；
- snapshot-ignore；
- streaming 不抢 editor/composer focus；
- Annotate 时自动 collapse，退出后恢复 document。

Product UI 实现已经独立为 `@rpa/ex-workbench`。`app/extension` 仅保留浏览器宿主、transport、surface composition；新增 document/editor/rendering 逻辑不得重新回流到 app。

## 14. 当前明确缺口

### 14.1 Workbench package boundary

Backend Workbench 已独立为 `@rpa/workbench`，Harness 不反向依赖它；这里不再是待抽取 package。后续只在出现真实 ownership defect 时继续收窄内部 facade/run/chat/resource 边界，不为了目录层级继续拆小 package。

### 14.2 Content / Workbench composition 边界

Frontend package 抽取已经完成。剩余工作是继续收窄 `app/extension` content bridge，只让它承担网页宿主、transport、mount/unmount 与浏览器生命周期，不重新拥有 Workbench document/UI 状态。

### 14.3 Durable Run history

AutomationRun event storage、frozen launch storage、reload/reducer 与 backend-restart terminalization 已落地，并有跨 service reconstruction 回归。Frontend 最后一公里也已闭环：Extension 初始 load 从 authoritative active Run projection reattach unseen non-terminal Run；Recent Run/History 通过 bounded Workbench-native `runHistory` summary + `getRun(runId)` 打开，不再进入 legacy Task history；已绑定 Run 从 active-only snapshot 消失时独立读取 terminal detail。当前剩余 durability policy 是 retention/cleanup；不能在没有产品策略时擅自删除历史 Run，高频 snapshot 也继续只携带 active/non-terminal detail。

### 14.4 Recovery semantics status

Workflow Recovery 已经在 ordinary `runSteps` 与 retained Program-first debugger 之间共享 `selectRecovery` / `runCheckpointRecovery` 的 matcher、priority、trigger 与 max-attempt 语义。Retained 路线额外保证 recovery 在同一 transaction/effect journal 内执行，并在需要时暴露 barrier approval。

剩余工作不是“接上 Recovery selector”，而是继续统一产品层 Recovery evidence/history 与更完整的测试矩阵。

### 14.5 Structural editing / deeper debugger

现有 Language Service 已有 rename/navigation，但 source patch 仍主要是文本/statement-level CAS。下一阶段才需要更稳定的 syntax-node structural edit，以及更完整的 transaction/effect journal Developer UI。

## 15. 回归证据

当前 Workbench 主要由以下测试锁定：

```text
packages/extension/workbench/src/shell/__tests__/
packages/extension/workbench/src/editor/__tests__/
packages/extension/workbench/src/pages/__tests__/
app/extension/src/content/__tests__/
packages/agent/workbench/src/**/**/*.test.ts
app/agent/tests/e2e/product_gui/product_interaction.spec.ts
app/agent/tests/e2e/product_gui/trust_boundary.spec.ts
app/agent/tests/e2e/product_gui/workbench_interaction_gate.spec.ts
app/agent/tests/e2e/product_gui/workbench_reload_scaling.spec.ts
```

默认根门禁还会覆盖 Extension build、Product GUI 与 dev-cdp。2026-09-09 Workbench UI review 收口时，frontend deterministic suite 为 234/234，真实 Chromium product GUI 为 10/10；reload/scaling 用真实 source-backed Run 验证了 bounded `runHistory(25)` 与显式 historical reopen。

因此本文不再把已受这些测试保护的能力标为 Missing。
