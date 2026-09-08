# Browser Automation IDE 产品交付收口 Spec

> Baseline：`61097246 chore(product): mark interaction baseline`
> 本文档是 baseline 之后的产品收口规范。它描述缺失的产品行为、必须保持的语义不变量和最终验收标准，不是对现有后端架构的重新设计。
> 本文件当前 intentionally 不纳入 baseline commit。

---

## 1. 目标

`rpa-browser` 的目标不是“功能很多的 Agent Demo”，而是一个可以长期使用的 **Browser Automation IDE**。

当前系统已经具备大量后端能力：Agent、Automation DSL、Program-first execution、Checkpoint、Recovery、Entity Rules、Teach、Annotate、Run、persistent Chat、resource document、revision/CAS 等。但一个能力只有同时满足以下条件，才算真正实现：

1. 用户能从正常产品路径发现它；
2. 用户能完成完整交互闭环；
3. 状态更新不会破坏 focus / scroll / cursor / selection / undo 等上下文；
4. 后端能力和 UI 控件语义一致；
5. 真实浏览器路径可验证，而不是只靠 isolated test；
6. 不需要用户知道内部 task/session/run id、selector、transport 等实现细节。

因此以下情况都不能视为完成：

- backend 有 `stopTask`，但用户界面没有 Stop；
- CSS 有 `overflow-y:auto`，但 streaming rerender 后滚动位置丢失；
- Tree-sitter 能算 folding range，但 editor 没有 folding UI；
- Run backend 有 pause/resume，但 Script 没有 debugger state；
- Chat repository 支持多个 Chat，但产品只能看 default Chat；
- 四角高亮出现了四个 corner，但框的是 action target 而不是 Entity；
- 单个 button smoke test 能跑通，却没有真实长程任务验收。

---

## 2. 固定产品模型

### 2.1 Browser World + Workbench

产品主界面固定为：

```text
┌──────────────────────────── Browser viewport ────────────────────────────┐
│                                                                         │
│  Browser World                          Workbench                        │
│                                         ┌─────────────────────────────┐ │
│                                         │ Script Chat Run Resource... │ │
│                                         ├─────────────────────────────┤ │
│                                         │ active document             │ │
│                                         │                             │ │
│                                         ├─────────────────────────────┤ │
│                                         │ Composer                    │ │
│                                         │ Agent / Build / Run         │ │
│                                         └─────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────────┘
```

Workbench 是 IDE 工作区，不是 dashboard。

禁止重新引入：

- Welcome/Home；
- Library dashboard；
- Workflow card canvas；
- JSON workflow editor；
- 独立 Task monitor 作为主产品；
- Settings New Tab 页面；
- 为了容纳功能而永久堆积 toolbar/action row。

### 2.2 Document 模型

Workbench 主要 document：

```text
Script
Chat
Run:<instance>
Procedure:<name>
Recovery:<name>
Page Knowledge:<name>
```

Script / Chat 是固定核心 document；Run / Resource 按需打开。

### 2.3 Composer 模型

Composer 固定在 Workbench 底部，并与 active document 正交：

```text
Agent | Build | Run                          [Send / Stop]
```

- `Agent`：Ask + Act；
- `Build`：Agent-assisted source editing；
- `Run`：运行当前 Automation / 提供 Run input/context；
- 切 document 不清空 draft；
- 切 mode 不清空 draft、不移动 focus、不重建 Composer。

### 2.4 Automation canonical state

Automation 的唯一 canonical state 是 DSL Source：

```text
DSL Source
    ↓
Tree-sitter / parser
    ↓
symbols / diagnostics / links
    ↓
Executable Program
    ↓ freeze
Run revision
```

AST、Outline、Plan、Run tree、Agent summary 都只能是 source 的派生视图。

---

## 3. Entity 语义不变量

Entity 是 Entity Rules 中明确建模的 Entity，不是 button、input、row action、selector、locator 或最终 click target。

例如：

```dsl
click entity.formMain.submit
```

必须解释为：

```text
Entity identity  = formMain / Order form
Entity geometry  = Order form root geometry
Entity highlight = Order form 四角边界

member/action    = submit
execution target = submit 对应的 DOM control
```

Entity chip hover/click 必须走：

```text
EntityRef
  ↓
Entity identity
  ↓
Entity root geometry
  ↓
four-corner highlight
```

禁止 action target → DOM control → register as Entity → highlight control。

四角视觉要求：中心透明、`pointer-events:none`、跟随 Entity geometry、不遮挡页面、不承担 action target debugging 语义。

验收 `entity.formMain.submit` 时必须同时证明 Entity highlight bbox 等于 Entity root bbox，而 action execution 落到 submit control。

---

# Part I — Workbench 生命周期

## 4. P0：Persistent Document Lifecycle

这是当前产品最重要的横切问题。

### 4.1 禁止全量 document remount

不允许把以下模式作为正常状态更新：

```text
state changes
  ↓
body.innerHTML = ''
  ↓
recreate document
```

这种实现会系统性破坏：

- `scrollTop / scrollLeft`；
- cursor；
- selection；
- undo/redo；
- input composition；
- native textarea/editor history；
- disclosure 展开状态；
- current search；
- focus owner；
- Chat bottom-follow 状态。

目标：每个打开的 document 拥有持久 view instance。

```text
DocumentView
├── persistent root
├── persistent editor/model
├── update(snapshot)
├── captureViewState()
└── restoreViewState()
```

### 4.2 Document View State

Script 至少保存 scroll、cursor、selection、undo/redo、folding、rename state。

Chat 至少保存 scroll、是否在 bottom、New activity state、ToolCall disclosure、draft、active Chat id。

Run 至少保存 scroll、selected/current Program node、expanded branches。

Resource 至少保存 scroll、editor cursor/selection、expanded sections、dirty draft。

### 4.3 Collapse

Collapse = hide，不是 unmount。

折叠期间 Agent/Run/Chat/draft 继续存在。重新展开必须恢复 active tab、scroll、editor state 和 Composer draft。

---

## 5. 所有滚动的统一规范

### 5.1 Chat scroll

```text
new content
  ├─ user currently at bottom → follow bottom
  └─ user scrolled upward      → preserve anchor + show New activity
```

硬性规则：

- 用户向上滚动后，streaming 不能把用户拉到底部；
- streaming assistant block 变高时保持 viewport anchor；
- ToolCall expand/collapse 保持视觉 anchor；
- 点击 `↓ New activity` 才跳到底；
- 发送自己消息后回到底部；
- 每个 Chat 独立保存 scroll；
- reconnect 不重置到顶部。

### 5.2 Script scroll

Typing、diagnostics、Build patch 不得无条件重置 scroll。Go to Definition、Run current-line reveal 等显式导航可以改变 scroll。

### 5.3 Run scroll

Run event streaming 不重置 scroll；用户查看历史节点时新 current node 不强制滚动；只有 follow-current 模式才自动跟随。

### 5.4 Tabs scroll

- tab strip 永不换行；
- wheel 转 horizontal scroll；
- active tab 自动保持可见；
- resize 不重置 scrollLeft；
- reorder 后 active tab 仍可见。

### 5.5 Overlay scroll

Quick Open / Settings 独立滚动。overlay open/close 不改变 underlying document scroll 和 focus state。

---

# Part II — Chat

## 6. Chat 是一等 IDE document

### 6.1 多 Chat

必须支持：

- New Chat；
- Chat list / Quick Open Chat；
- 切换 Chat；
- rename Chat；
- delete/archive Chat；
- 每个 Chat 独立 draft；
- 每个 Chat 独立 scroll；
- 显示是否存在 active turn；
- active turn 不因切 Chat 而终止。

不要求常驻 conversation sidebar，可以通过 compact selector / Quick Open / command palette 完成。

### 6.2 Chat / Branch / Conversation / Execution Session

Chat 的产品文档、模型 conversation 和单轮执行生命周期必须分开建模，不能再把 `SessionManager` task 当成 conversation owner。

```text
Chat Document
│
├── Branch main ── Conversation C1 (persistent pi Session)
│   ├── Turn 1 ── ExecutionSession E1
│   ├── Turn 2 ── ExecutionSession E2
│   └── Turn 3 ── ExecutionSession E3
│
└── Branch fork ── Conversation C2 (fork from an exact C1 entry)
    └── Turn 2' ── ExecutionSession E4
```

四种 identity 的职责固定为：

- `ChatId`：产品级 document identity，承载 title、archive、draft、scroll、公开 transcript projection；
- `BranchId`：同一 Chat 内的一条线性 conversation timeline；
- `ConversationId`：模型上下文 identity，由 pi Session 持有结构化 `user / assistant / toolResult` history、tool-call linkage 和稳定 provider `sessionId`；
- `ExecutionSessionId`：一次 turn 的运行 identity，只负责 running / pause / resume / stop / HITL / report 等执行状态。

必须保持以下不变量：

1. 同一 Branch 的后续 turn 必须继续同一个结构化 Conversation；第二条消息不是新建空 Agent 后把公开 transcript 拼成 prompt；
2. provider 可见 history 必须保留原始 role、tool call、tool result 关系；`ChatRepository` 的 sanitized transcript 只是产品 projection，绝不能反向成为模型上下文真相；
3. 同一 Conversation 使用稳定 provider `sessionId`，即使相邻 turn 分别属于 E1/E2 等不同 ExecutionSession；
4. Stop/Pause/terminal settle 只改变当前 ExecutionSession，不销毁 Conversation；下一条用户消息仍可继续该 Branch；
5. 进程重启后必须从持久 pi Session 恢复结构化 Conversation，而不是从 UI transcript 文本重放；
6. Edit / Regenerate / Branch 必须从精确 conversation entry fork 新 Conversation；禁止静默改写既有 history，也禁止通过复制可见文本伪造 branch。

Execution Session id 是内部 identity，不常驻显示。产品只暴露 running / paused / stopping / failed / completed 和可操作控制。

### 6.3 Send → Stop 同槽位切换

Composer action slot 必须稳定：

```text
idle          [↑ Send]
pending       [■ Stop]
thinking      [■ Stop]
tool-running  [■ Stop]
responding    [■ Stop]
waiting-user  [■ Stop]
stopping      [■ disabled]
paused        [▶ Continue]
resuming      [▶ disabled]
```

禁止 running 后只是 disable Send。Stop 不能藏在低频菜单，也不能在不同位置跳动。

上述状态必须来自一个唯一的 `ChatTurnMachine`，Composer、Chat header、spinner/status text 都只能投影该状态机，禁止分别从 `activeTurn`、assistant block、tool block 和本地 boolean 猜状态。

Turn FSM 至少覆盖：

```text
idle
  ↓ submit
pending-model
  ├─→ thinking ───────────────┐
  ├─→ tool-running ───────────┤
  ├─→ responding ─────────────┤
  └─→ waiting-user            │
                              ↓
                         pending-model ...

control side states:
pausing → paused → resuming
stopping → terminal
```

状态机只读取当前最新 turn 的 block slice；历史 branch/turn 的残留 streaming 标记不得驱动当前 Composer。

### 6.4 Keyboard

- Enter：Send；
- Shift+Enter：newline；
- IME composition Enter 不发送；
- running 时 Enter 不注入新 mutation；
- Escape 不等于 Stop；
- 空 Composer 时 ArrowUp 恢复上一条输入。

### 6.5 Message actions

User message hover/focus 使用紧凑 symbol-only chrome：

```text
[copy] [edit] [branch]
```

Assistant message 同样只显示 symbol：

```text
[copy] [regenerate] [branch]
```

Tool Call：

```text
[copy summary] [copy sanitized result] [details disclosure]
```

上述 `[]` 表示图标动作，不是可见文字按钮。文字仅允许存在于 tooltip / `title` / `aria-label`；hover chrome 不得占用消息正文的常驻大块空间。

### 6.6 Edit message / Branch

编辑历史 user message 不静默改写 history，而是形成 branch。

```text
existing history
    ↓ edit old message
fork branch
    ↓
new downstream turns
```

最小 branch 能力：当前 branch indicator、previous/next sibling、branch from here、edit 自动 branch。

### 6.7 Copy

支持 Copy user message、assistant response、code block、Tool Call summary、sanitized Tool result。禁止复制 hidden chain-of-thought、credential、raw selector、transport payload。

### 6.8 ToolCall

Chat block 必须是结构化事件的函数式 projection，不允许 DOM renderer 解析 `<thinking>` 文本标签，也不允许把 raw tool JSON 直接 dump 成 UI。

第二级 block FSM 至少包含：

```text
ThinkingBlock
streaming → complete

ToolCallBlock
running → succeeded
        ↘ failed

ToolOutputBlock
pending → streaming → complete
                    ↘ failed
```

Pi 的 `thinking_start/delta/end`、`tool_execution_start/update/end` 必须先在 Agent/Workbench projection 层正规化，再进入 durable Chat reducer；一个 logical block 保持稳定 `blockId` 并原位演进，禁止每个 delta 新增一行。

Tool Call 默认一行 concise summary；展开 sanitized details；disclosure 不破坏 scroll anchor。`toolName` 可以作为内部 typed-renderer dispatch key，但 raw args/result、duration、selector、transport payload 不进入普通产品 projection。

Tool presentation 必须走 renderer registry，而不是 `chat.ts` 中不断增长的 tool-name `if/switch`：

```text
ToolCallBlock / ToolOutputBlock
        ↓ toolName
ToolRendererRegistry
        ├─ BrowserNavigationToolRenderer
        ├─ BrowserInspectionToolRenderer
        ├─ BrowserActionToolRenderer
        ├─ ProgramToolRenderer
        ├─ DebugToolRenderer
        └─ specialized/fallback renderer
```

不同工具/工具族允许完全不同的 DOM presentation（例如 URL、源码、diff、terminal output、debug state）；新增专用 renderer 不应修改 Chat document renderer。只有 renderer 对应的 presentation adapter 可以选择哪些字段进入 UI，默认必须 fail-closed 到 sanitized summary。

---

# Part III — Composer

## 7. Composer 作为稳定输入面

### 7.1 Draft persistence

Composer draft 至少按 `chatId + mode` 保存。切 tab、mode、collapse、overlay、streaming 均不丢 draft。

### 7.2 Context tokens

支持 compact context tokens，例如：

```text
@OrdersPage
#LoginSupplier
Selection: lines 12-18
Run: current node
Entity: Order form
```

禁止展示 opaque id / selector / serialized UI state。

### 7.3 Large paste / attachment

Agent Composer 支持一等 typed attachment，而不是把文件内容拼进 message string。当前支持 text 与 PNG/JPEG/WebP image；单条消息最多 8 个 attachment，text 单项最多 512 KiB、image 单项最多 5 MiB、总计最多 12 MiB。Backend 是最终边界，必须校验 exact fields、真实 UTF-8 / base64 解码字节数、media type、重复 id 和总大小；伪造 metadata 必须 fail closed。

大段 paste 超过阈值后转成 text attachment token，而不是无限拉高 Composer。文件选择、clipboard image/file 与 drag/drop 共用同一 attachment draft；attachment-only Chat turn 合法。附件 draft 与普通文本一样按 `chatId + mode` 隔离，切 Chat/mode/collapse 后恢复；读取中的文件不能被 Send 抢跑，remove 在发送前立即生效，发送失败保留 draft，发送成功只清除实际提交的 Chat draft。

Chat transcript 只展示 name/kind/media type/size 等 metadata，不展示 text payload 或 image base64。完整 payload 只存在于 durable Chat event / Agent execution seam，用于 provider native image input、text context，以及 Edit/Regenerate 的同一 turn 语义恢复；不得通过普通产品 UI、copy action 或 tool presentation 泄漏原始 payload。

### 7.4 Mutation ownership

已有 Agent/Build/Run mutation 时，新 mutation 不能无序注入；提供 Stop/Pause/Amend 语义，disabled 必须解释原因。

---

# Part IV — Script

## 8. Script 是真正的代码编辑器

当前 custom textarea + projection 可以作为过渡实现，但行为必须达到 Monaco/VS Code 编辑器基线。

### 8.1 已有底座必须保留

- DSL source canonical；
- line number；
- syntax highlight；
- authoritative validation；
- Tree-sitter syntax/symbol service；
- scope-aware completion/intellisense：local symbol、`input`、DSL keyword、pure compute operator；
- Go to Definition；
- Find References；
- Rename local symbol；
- syntax-aware selection；
- dirty state；
- revision/CAS save；
- Quick Open Automation。

### 8.2 缺失 editor 能力

必须实现：

- persistent editor model；
- stable undo/redo；
- cursor/selection persistence；
- Find / Replace；
- folding；
- multi-cursor 基本能力；
- inline diagnostics + hover；
- symbol hover；
- Ctrl/Cmd+Click navigation；
- editor context menu；
- Problems view/overlay；
- Outline/breadcrumb 至少一种。

### 8.3 Script identity

Script tab 应表达当前 Automation identity，而不是永远只有 `Script`。

例如：

```text
Script · Untitled
Script · invoice-reconcile
```

未命名 Automation 仍然直接编辑；第一笔编辑形成 durable draft；rename/export/pin revision 时再要求稳定 identity。

### 8.4 Run current buffer

**Run 不得要求先 Save。**

```text
current editor buffer
    ↓ validate
freeze immutable run revision
    ↓
Run Instance
```

即使 dirty，也可 Run 当前合法 source。Run revision 可复现，但不必等同 persisted Automation revision。

### 8.5 Build patch

Build 修改必须落到真实 editor model，并支持 revision-aware patch、stale conflict、自动 validate、concise semantic change、可展开 diff、source reveal 和 undo。

---

# Part V — Run / Debug

## 9. Formal Run

每个正式运行实例拥有自己的 Run document，并保留 frozen revision、Program tree、current node、source location、semantic action、EntityRef、output、failure、controls、history reopen。

关闭 Run tab 只关闭视图，不停止 runtime。

### 9.1 统一 execution controls

固定顺序：

```text
Continue | Pause | Step Over | Step Into | Step Out | Restart | Stop
```

状态只改变 enabled/visible，不改变常用操作的位置。

### 9.2 Debug capability

完整 debugger 需要 Pause、Continue、Stop、Restart、Step Over、Step Into、Step Out、Breakpoint、current instruction mapping、Script current-line decoration、Run ↔ Script navigation。

Backend 不支持时不得伪造；capability 缺失必须作为 backlog，而不是隐藏按钮后宣称完成。

### 9.3 Script Debug decorations

Script editor 必须支持 breakpoint gutter、enabled/disabled breakpoint、current instruction arrow、current-line highlight、error/paused decoration。

Breakpoint 可以附加条件。conditional breakpoint 必须使用 DSL pure compute expression，在 `beforeStatement` 的 frozen scope（`input/vars/output/failure`）上求值；不得为了判断条件执行浏览器副作用。非法条件、重复行和非 boolean root 必须在 Run 启动前拒绝。Restart 必须继承冻结 Run spec 中的原条件，而不是重新读取当前编辑器状态。

默认快捷键：

```text
F5          Run / Continue
F9          Toggle Breakpoint
F10         Step Over
F11         Step Into
Shift+F11   Step Out
Shift+F5    Stop
```

### 9.4 Run compare / Program overview

Run compare 是 Run document 内的只读分析状态，不是新的 dashboard，也不得改变任一 runtime。候选 Run 只来自真实 Workbench Run projection；比较字段只允许使用 authoritative revision/status/output/failure/Program lifecycle。Program 差异按 source path 对齐，缺失路径明确表示 only-left / only-right，不得用 tool call 数量、估算耗时或推断成功率补齐数据。

Program overview 必须由 backend `program.nodes/parentId/children/lifecycle` 原样构成 node-link graph；节点数、边数、current node、lifecycle 均与 backend projection 一致。Graph 与 Program tree 共用 selection/expanded state；点击 graph node 必须能够定位/展开对应真实 tree node。Streaming 更新不得重置用户选择或折叠状态。

---

# Part VI — Tabs / Chrome / Overlay

## 10. Tabs

必须支持 horizontal scroll、active auto reveal、close、middle-click close、pin、drag reorder、MRU document switch command、Close document command、Close Others、Copy Name、stable dirty/close slot、order/pinned persistence。Chromium 保留的 `Ctrl/Cmd+W`、`Ctrl/Cmd+Tab` 不作为 content Workbench 默认键；命令仍进入统一 keybinding registry/Command Palette，用户 override 也必须通过 browser-reserved conflict 检测。

禁止 tab wrap。

## 11. Quick Open

统一打开 Automation、Procedure、Recovery、Page Knowledge、Run history、Chat 和 Commands；支持 fuzzy search、keyboard selection、grouping、recent ranking、focus restore。

## 12. Settings

ordinary Workbench Settings 是 viewport-level transient surface。逐步覆盖 Model、Browser、Editor、Agent、Run/Debug、Keybindings、Developer mode；支持搜索，不改变 Workbench width，关闭恢复 focus。content surface **不创建 credential secret input**，只显示 configured/missing 与 `Open Model Settings`；API key/token 等 secret entry/save 只允许在 extension-owned trusted Settings surface。

Keybindings 必须由同一个 command → binding registry 驱动实际 dispatch 和 Settings 展示，不得维护一张“说明用快捷键表”。用户 override 使用 portable `Mod` 语义统一 Ctrl/Cmd，持久化到本地 preference；录制时必须检测冲突，关闭 Settings 必须取消 capture。修改后已有 persistent editor 与 Run controls 立即使用新 binding，无需 remount。

Developer mode 是独立的只读 observability surface，不得把完整 `AgentRunReport` 原样暴露给前端。允许显示 session 生命周期、provider/model/execution mode、context chars/bytes 与 budget pressure、input/output/cache read/cache write/total token、prompt-cache read ratio、cost，以及 tool/read/control/effect/failure/repair 计数；运行中即使 report 尚未生成，也必须至少显示当前 session/run identity 和状态。禁止显示 prompt、attachment text/base64、request source、tool args、selector、toolCallId、Program source/materialized source/output、terminal output 或 interaction payload。HTTP、`agent.product` Action/message transport 和 Developer UI 必须共享同一个 typed diagnostics projection，普通产品 surface 继续禁止 provider/model/session/internal id 等内部术语。

---

# Part VII — Resource / Authoring

## 13. Resource documents

Procedure / Recovery / Page Knowledge 是 IDE resource document。DSL Resource 共享 Script editor 能力：diagnostics、save/conflict、definition/reference/rename、persistent view state。

Page Knowledge 不暴露 raw JSON，并始终保持业务 Entity 模型。

Resource rename 属于 refactoring，不是 tab label rename。Procedure / Recovery / Page Knowledge 改名时，resource identity 与所有持久引用必须在同一 workflow 事务中迁移：Automation DSL、checkpoint body DSL、recorded/serialized checkpoint steps，以及显式 `entity_rules` profile control 都必须结构化重写；不得对源文本做无边界全局替换。事务必须在首个写入前完成 CAS / whole-workflow inventory 校验，失败时 artifact 与 manifest 全回滚；catalog 的人类标题/创建时间等 identity metadata 随资源迁移。Backend open `documentId` 保持稳定；Workbench tab/name-derived identity、pin/MRU/scroll 与 persistent editor view 原位迁移，不得因为 rename 重建 CodeMirror。

## 14. Teach / Annotate

Teach / Annotate 是 authoring operation，不是顶层模式页。必须明确进入 authoring state、明确 pointer capture、Escape 优先退出、save/discard 清楚，完成后回到来源 document/context。

---

# Part VIII — Focus / Keyboard / Pointer

## 15. Focus

Chat streaming、ToolCall update、Run event、diagnostics、connection status、background refresh 均不得抢 focus。

Overlay 关闭必须恢复打开前 focus owner。

## 16. Keyboard

```text
Ctrl/Cmd+P        Quick Open
Ctrl/Cmd+Shift+P  Command Palette
Ctrl/Cmd+S        Save/pin revision when meaningful
F2                Rename
F5                Run / Continue
F9                Breakpoint
F10               Step Over
F11               Step Into
Shift+F11         Step Out
Shift+F5          Stop
Escape            close top transient surface
```

Global shortcut 不得吞掉正常 editor/composer 输入。

MRU document switch / Close document 仍属于 registry command，但 content surface 不为其使用浏览器保留的 `Ctrl/Cmd+Tab` / `Ctrl/Cmd+W` 默认键。上表是经过 host capability 约束后的 registry default，不是硬编码常量。除 Escape 这类 transient-surface ownership key 外，产品命令快捷键允许在 Settings 中覆盖；录制时必须拒绝/警告已知 browser-reserved binding。UI tooltip、Command Palette dispatch 与实际 key handler必须读取同一 effective binding。

## 17. Pointer ownership

Workbench 只接管自身 rectangle；Browser World 其他区域正常操作；Entity highlight 不接管 pointer；overlay backdrop 才接管 viewport；Teach/Annotate capture 时显式改变 state。

---

# Part IX — Long-horizon Agent acceptance

## 18. 禁止用真实 API 做大量短 smoke

button click、Entity reveal、transport、UI state、Stop wiring、parser/DSL、Run state machine、Chat rendering、scroll/focus behavior 都必须 deterministic/local，不消耗真实 provider API。

## 19. 真实 provider 只跑长程任务

真实模型验收必须：

- 使用用户在 Settings 中已经选择的 provider/model/credential；
- 不由测试代码擅自更换 provider/model/route；
- 一个 Conversation Branch 跨多个 turn 使用稳定 provider `sessionId`；ExecutionSession 可以逐 turn 更换；
- 单个长程 turn 内的多个连续阶段保持同一 Agent execution context；
- 同一 Branch 的后续 turn 直接复用结构化 message/tool history，不把 sanitized Chat transcript 重新拼进 prompt；
- 收集 cacheRead/cacheWrite/input/output/cost；
- 避免大量 cold-start。

示例：inspect page → identify entities → dismiss alert → query A → verify → query B → verify → restore → reversible operation → final verification → summarize。

至少记录 model request count、input/output tokens、cache read/write、cache ratio、tool count、latency、cost、terminal outcome。

---

# Part X — 实施优先级

## 20. P0：阻止产品继续“看起来能用”

1. Persistent Document Lifecycle；
2. Chat 使用真实 persistent pi Conversation：同一 Branch 连续 turn 保留结构化 role/tool history 和稳定 provider session identity，禁止 transcript prompt replay；
3. Chat 正常 scroll + bottom-follow + anchor；
4. Send ↔ Stop 同槽位；
5. `chatStop/pause/resume/create` 真正接入 Workbench UI；
6. 多 Chat 切换/New Chat；
7. Script cursor/selection/undo/scroll 保持；
8. dirty current buffer 可直接 Run，自动 freeze revision；
9. Run Stop 从真实 UI 可达；
10. tabs active auto reveal + Ctrl/Cmd+W；
11. collapse/overlay 不破坏 document state；
12. Entity root highlight invariant 永久回归；
13. 真实 GUI 长时间使用路径验收。

## 21. P1：达到成熟 IDE/Agent 基线

1. Chat edit message；
2. Chat branch；
3. Chat copy/regenerate；
4. Chat history/rename/archive；
5. Script folding；
6. Find/Replace；
7. Problems；
8. Outline/breadcrumb；
9. Build diff/reveal/undo；
10. Debug Step Over/Into/Out；
11. breakpoints；
12. Script current instruction decoration；
13. Run ↔ Script navigation；
14. tab drag reorder + MRU；
15. context menus；
16. Resource symbol navigation。

## 22. P2：高级效率能力

1. keybinding editor（已实现）；
2. richer completion/intellisense（已实现）；
3. conditional breakpoint（已实现）；
4. multiple Run compare（已实现）；
5. richer overview graph（已实现）；
6. advanced resource refactoring（已实现）；
7. attachment management（typed text/image、large-paste、per-Chat draft、metadata-only projection、durable replay 已实现）；
8. richer session/cache diagnostics in Developer mode（typed sanitized projection、context/cache/token/cost/tool/repair accounting 已实现）。

---

# Part XI — Definition of Done

## 23. Chat DoD

Chat 完成必须同时满足：能创建/切换/重命名多个 Chat；同一 Branch 多连续 turn 复用一个持久结构化 pi Conversation 和稳定 provider session identity；第二轮 provider context 保留先前 `user/assistant/toolResult` 结构而第二轮 user prompt 本身不夹带 transcript；Conversation 可跨进程重启恢复；running 时 Send slot 变 Stop；Stop 真正终止 active ExecutionSession 但不销毁 Conversation；streaming 正常滚动；用户上滚不被拉回；有 New activity；message 可 copy；user message 可 edit 并从对应 conversation entry fork branch；branch 可切换；ToolCall disclosure 不破坏 scroll；切 Chat/document 后恢复 scroll/draft。

## 24. Script DoD

Script 完成必须同时满足：persistent editor model、source canonical、undo/redo、cursor/selection/scroll persistence、syntax highlight、diagnostics、folding、Find/Replace、definition/reference/rename、dirty current buffer 可 Run、immutable run revision、breakpoint/current-line/debug integration、Build patch 直接作用 editor model、conflict 不静默覆盖。

## 25. Run DoD

每个 Run 有真实 Program/revision；current node/source/action truthful；Entity reveal 正确；Pause/Continue/Stop 可用；debugger capability truthful；Step/Restart/Breakpoint 完整后才称 Debugger；closing view != stopping runtime；scroll/selection 在 streaming event 中稳定。

## 26. Workbench DoD

一小时连续使用不会因为 rerender 丢 cursor/scroll/focus；collapse/reopen、overlay open/close、tab switch 都保持状态；Agent/Build/Run 三模式位置稳定；所有关键执行都有 Stop；用户不需要内部 id/selector；无 Welcome/dashboard 式中间页；UI 保持高密度 IDE 语言。

## 27. Real acceptance DoD

发布前必须由真实 `dev:cdp` 浏览器完成：正常进入 → Settings 模型 → New Chat → 多阶段长程 Agent task → 在同一 Chat 追问前一轮观察/Tool result 并确认是真多轮 → 中途滚动/切 Script/返回 → Stop 当前 turn 并确认 Conversation 仍可继续 → 再完成一个长任务 → Build 修改 Script → 手工编辑 Script → dirty buffer 直接 Run → Run/Entity/debug interaction → Resource edit → collapse/reopen → Quick Open/Settings overlay → 最终确认 conversation continuity 与 scroll/cursor/selection/draft 均未异常丢失。

真实 provider 验收只使用 Settings 中用户已明确配置的模型，不自动切换模型/route。

---

## 28. Baseline 之后的判断标准

Baseline `61097246` 代表当前语义和运行时底座已经存在，但产品交互仍未达到本 Spec 的 DoD。

之后任何“完成度”汇报必须按本文档逐项评估，不允许再用“接口已经有”“测试都是绿的”“按钮已经渲染了”“四个角出现了”“backend 支持”作为独立完成依据。

唯一有效的问题是：

> 一个不知道内部实现的用户，能否在真实浏览器里连续完成完整工作，并且整个 IDE 在滚动、焦点、状态、停止、恢复、编辑和调试上始终保持可预测？

只有答案为“是”，产品才算真正完成。
