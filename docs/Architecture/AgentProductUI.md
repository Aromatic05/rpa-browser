# Browser Automation Workbench UI Specification

Status: Design. 本文定义 rpa-browser 的最终产品界面：**左侧真实网页 + 右侧固定 Automation Workbench**。

交互与运行语义见 [AgentProductInteraction.md](./AgentProductInteraction.md)，Automation/DSL 资产模型见 [AutomationModel.md](./AutomationModel.md)。

---

## 1. 产品形态

rpa-browser 不采用 Welcome / Home / Task / Library 等产品页面。

浏览器页面本身就是 Automation 的 World；右侧侧栏就是持续存在的工作台。

```text
┌──────────────────────────── Browser World ───────────────────────┬──────────── Workbench ────────────┐
│                                                                 │ [Script] [Chat] [Run…] [×]       │
│                                                                 ├───────────────────────────────────┤
│                                                                 │                                   │
│                         real webpage                            │            active tab             │
│                                                                 │                                   │
│                                                                 │                                   │
│                                                                 ├───────────────────────────────────┤
│                                                                 │ 给 Agent 指令……                   │
│                                                                 │                                   │
│                                                                 │ [Agent ▾]                    [↑]  │
└─────────────────────────────────────────────────────────────────┴───────────────────────────────────┘
```

产品只有两个永久空间：

1. **Browser World**：左侧真实网页；
2. **Automation Workbench**：右侧固定侧栏。

所有其它能力均在 Workbench 内通过 document tab、Agent composer、inline interaction 或临时 overlay 表达。

### 1.1 核心原则

- 网页始终是主画布，不为 IDE 导航树额外让出空间；
- Workbench 用顶部多 tab 复用有限的右侧面积；
- Automation DSL Source 是可直接编辑的一等公民；
- Agent 与用户围绕当前 Page / Script / Run / Resource 工作；
- Run 是运行实例视图，不是聊天消息流；
- raw tool / JSON / Step / selector / trace 永远不是普通产品 UI；
- 没有 Welcome page，也没有要求用户先理解 Workspace/Task/Library 才能开始工作。

---

## 2. Workbench Shell

### 2.1 Geometry

- 固定于页面右侧；
- full viewport height；
- overlay 网页，不修改站点自身 DOM layout；
- 默认宽度：420px；
- 最小宽度：340px；
- 推荐最大宽度：720px；
- 左边缘可拖动调整宽度；
- 宽度按浏览器 profile/workspace 持久化；
- collapse 后变成右侧窄 launcher；
- 展开后恢复最近宽度和 tab。

用户显式进入高密度 Script 编辑时，可以拖宽 Workbench。产品不自动抢占网页宽度。

### 2.2 Shell 分区

Workbench 永远只有三层：

```text
┌──────────────────────────────────┐
│ Document Tabs                    │  固定顶部
├──────────────────────────────────┤
│                                  │
│ Active Document                  │  主体，可滚动/编辑
│                                  │
├──────────────────────────────────┤
│ Agent Composer                   │  固定底部
└──────────────────────────────────┘
```

不增加左侧资源树、第二侧栏或永久底部 console。

### 2.3 Header / chrome

Workbench chrome 只包含：

- document tabs；
- tab overflow；
- `+` / Open Resource；
- collapse；
- `⋯`：Developer Mode、设置、连接状态等低频功能。

禁止把下列内容常驻 header：

- provider/model；
- task/session/run id；
- token usage；
- elapsed time；
- tool count；
- fake progress。

---

## 3. Document Tabs

顶部 tabs 表示**当前打开的工作对象**，不是 SaaS 页面导航。

常见 tab：

```text
[Script] [Chat] [Run: Invoice #18] [Procedure: Login] [Page: Orders]
```

### 3.1 Tab 类型

#### Script

当前 Automation 的 canonical DSL Source。

- 默认固定在左侧第一项；
- 一个 Workbench 同时有一个 active Automation；
- 切换 Automation 时 Script tab 切换其 document identity；
- 未打开 Automation 时仍保留 Script tab，但只显示最小 empty editor state，不显示欢迎页。

#### Chat

Agent/Build 共用的 Codex 式 transcript。

- 默认固定在 Script 之后；
- Ask/Act、Build 修改、HITL、semantic Browser Action 均进入这里；
- Chat 不承担 Run 的结构化进度显示。

#### Run

一个具体 Run Instance。

- 每次正式运行可以打开一个 `Run: <name>` tab；
- 多个历史/并行可观察 Run 可以保留为多个 tab；
- 正在运行的实例 tab 带低噪声状态点；
- 关闭 tab 不等于 Stop Run。

#### Resource

按需打开的 Automation resource：

- Procedure；
- Recovery；
- Page Knowledge；
- Demonstration / Example（若需要人工查看）；
- 未来其它 DSL module/symbol resource。

这些是 IDE document，不是 Library card。

### 3.2 Tab 行为

- tabs 可水平滚动；
- 支持关闭、固定、最近访问顺序；
- 关闭有 unsaved source 的 tab 必须先保存/丢弃；
- active Run tab 关闭只关闭视图，不停止 runtime；
- resource 可以通过 symbol Ctrl/Cmd+Click、Go to Definition、Agent link 或 `+` 打开；
- `Ctrl/Cmd+P` 或等价 command palette 用于快速打开 Automation/resource/run，不另建 Library 页面。

---

## 4. Agent Composer

Composer 固定在 Workbench 底部，**不属于 Chat tab**。

因此用户正在看 Script、Run 或 Resource 时仍可直接给 Agent 指令。

```text
┌──────────────────────────────────┐
│ 把这里改成遍历全部分页          │
│                                  │
│ [Agent ▾]                   [↑] │
└──────────────────────────────────┘
```

### 4.1 Interaction mode

Composer 的 mode selector 至少包含：

- **Agent**：Ask + Act，主要上下文是当前 Browser World；
- **Build**：创建/修改 Automation，主要上下文是当前 Script/selection/resource。

`Run` **不是 composer mode**。Run 是一个 runtime document。

### 4.2 默认模式

- 普通网页进入 Workbench：默认 `Agent`；
- 用户正在 Script/Procedure/Recovery 编辑器中并触发“修改当前程序”类指令时，UI 可以建议切换 Build，但不得静默改变用户明确选择；
- 从 Agent 选择 “Build this automation” 后切换为 Build，并建立 Automation Draft。

### 4.3 Composer 上下文

发送一条指令时，系统可绑定：

- 当前 browser tab / URL；
- 当前 Workbench document；
- Script selection / syntax node；
- 当前 Entity；
- 当前 Run Instance / Program node；
- 当前 Resource symbol；
- 用户显式添加的附件/页面范围。

这些上下文以结构化引用进入 Agent，不通过把整个 UI 状态序列化成 JSON 展示给用户。

### 4.4 Mutation guard

- Agent/Build 有浏览器 effect 正在执行时，不允许无序地把新文本注入 transaction；
- 在 Task Amendment 尚未实现前，Send 可以暂时 disabled，但 Composer 仍保持可见；
- Run 占有 workspace mutation ownership 时，用户仍可 Ask 当前 Run，但新的 Agent/Build mutation 必须等待、暂停或停止 Run；
- HITL resolution 具有比普通 composer 更明确的当前执行边界。

---

# Part I — Script / Build

## 5. Script 是 Automation 的一等公民

Automation Agent 对应 Coding Agent 的 source file，是 **Automation DSL Source**。

Build 不维护另一个隐藏的 JSON workflow 作为真实状态。

```text
Automation
├── DSL Source              <- canonical, editable
├── Syntax Tree             <- Tree-sitter / parser derived
├── Symbols                 <- Entity / Procedure / Recovery / input / output
├── Diagnostics             <- compile/link/validate
├── Revision                <- versioned source
└── Executable Program      <- derived by compile pipeline
```

关系：

```text
DSL Source
   ↓ parse / Tree-sitter
Syntax Tree
   ↓ link / normalize / validate
Executable Program
   ↓ freeze revision
Run Instance
```

### 5.1 Canonical state

- Source 是 canonical state；
- AST、Plan、Outline、Run graph 都是 source/program 的派生投影；
- Agent 修改 Automation 必须最终落实为 source patch；
- UI card/plan 不得成为无法回写 Source 的第二套真相；
- 普通产品 UI 不使用 JSON editor 表达 Automation。

---

## 6. Script Editor

Script tab 是真正可编辑的程序编辑器。

第一阶段至少支持：

- DSL source text editing；
- syntax highlight；
- line/column；
- compile diagnostics；
- dirty/saved state；
- undo/redo；
- Agent source patch；
- semantic diff；
- Test Run；
- Save Automation revision。

后续通过 Tree-sitter / language intelligence 增加：

- incremental parse；
- syntax-aware selection；
- folding；
- structural navigation；
- go-to-definition；
- find references；
- rename symbol；
- structural patch；
- AST node identity / revision conflict handling。

### 6.1 不把 AST 做成 JSON viewer

Tree-sitter 的作用是提供编辑和语义基础设施，而不是展示：

```text
{"type":"for_statement","children":[...]}
```

普通用户看到的仍是 DSL Source。

结构视图如需要，应是 source-aware outline/folding/navigation，不是 JSON dump。

### 6.2 Agent patch

Agent 在 Build 模式中的核心 effect 是修改真实 Source。

例如：

```diff
 invoices = query InvoiceTable
-download invoices
+for page in invoices.pages {
+    download page.invoices
+}
```

要求：

- patch 对应明确 source revision；
- apply 前检查 expected revision/node context；
- 用户同时修改产生冲突时进入 source conflict，不静默覆盖；
- patch 成功后立即 parse/link/validate；
- Chat 中只显示 concise semantic change 和可展开 diff；
- Script tab 是最终权威内容。

---

## 7. Program Outline

大型 Automation 需要宏观结构，但不建立永久侧边树。

Outline 是 Script 的派生辅助层，可在 editor 内折叠显示、顶部 breadcrumb 或临时 overlay 中出现。

示例：

```text
月度发票处理

prepare
for vendor in vendors
    login
    collect invoices
    download
    reconcile
report
```

### 7.1 Focus/Zoom

在窄 Workbench 中，Outline 采用“聚焦当前 branch”而不是展开整个树：

```text
‹ 月度发票处理

for vendor in vendors
├─ login
├─ collect invoices
├─ download
└─ reconcile
```

进一步聚焦：

```text
‹ for vendor

download invoices

Uses
  Procedure  DownloadInvoice
  Page       InvoiceTable
Recovery
  Relogin
```

### 7.2 Full overview

完整 Automation graph 是**按需 overlay**，不是永久 pane。

用户显式打开 Overview 时可覆盖左侧网页或 Workbench 主体，关闭后恢复原布局。

Overview 适合：

- 大型分支/循环结构；
- Procedure dependencies；
- Recovery edges；
- HITL barrier；
- inputs/outputs；
- current Run node。

---

## 8. Build mode

Build 是 Agent-assisted programming，不是另一张 Dashboard。

用户在任何 tab 中通过 Composer 选择 `Build`：

```text
User
把这个流程改成遍历所有供应商，并且失败后重新登录再试两次。

Agent
我会修改供应商循环和下载恢复路径。

Program changed
+ 遍历 suppliers
+ download 失败 -> Recovery Relogin
+ retry = 2
```

真正修改发生在 Script/Resource source。

### 8.1 无 Automation 时

用户在 Build 模式首次描述目标：

1. 创建 unsaved Automation Draft；
2. Script tab 立即绑定该 Draft；
3. Agent 开始生成 DSL Source；
4. Source 流式/分批 patch 到真实 Script；
5. parse/link/validate；
6. 用户可直接编辑；
7. 保存由用户显式触发。

不进入“创建向导”或 Welcome page。

### 8.2 Program before Act

Build 的默认纪律：

```text
Goal
  ↓
write/modify Program
  ↓
validate Program
  ↓
Test Run
  ↓
inspect world/effects
  ↓
repair Program
```

Build 不以“先让 Agent 点网页，成功后再反推 Automation”为主要路径。

Recording/Demonstration 只是一种输入证据。

---

## 9. Resources 是可引用代码对象

Procedure / Recovery / Page Knowledge / Demonstration 不做成一个永久 Library 页面。

它们通过 symbol/reference 成为 Automation 的 dependencies。

### 9.1 Procedure

DSL 中：

```text
use LoginSupplier(vendor)
```

用户可：

- Ctrl/Cmd+Click -> `Procedure: LoginSupplier` tab；
- Go to Definition；
- Find References；
- Agent 修改；
- Teach / Record implementation。

### 9.2 Recovery

```text
recover with Relogin
```

作为可打开、可编辑、可引用的 Recovery resource。

### 9.3 Page Knowledge

```text
orders = query OrdersTable
```

`OrdersTable` 解析到 Page Knowledge/SemanticBindings。

用户可以：

- hover 查看 symbol 信息；
- click -> 页面四角框定；
- Go to Definition -> `Page: Orders` resource tab；
- Annotate / repair binding。

### 9.4 Teach / Annotate 的归位

Teach / Annotate 是 resource authoring operation，不是产品 mode/tab hierarchy 的顶层入口。

- **Teach Procedure**：用户通过网页演示来创建/修改 Procedure source；
- **Teach Recovery**：演示已知失败状态的恢复程序；
- **Annotate**：创建/修改 Page Knowledge symbol/binding；
- **Demonstration**：保存的人类示例，可作为 Agent/Build 的 evidence/reference。

它们最终都服务于可引用资源或 Program，不形成第四、第五个工作模式。

---

# Part II — Shared Chat / Agent Stream

## 10. Chat tab

Chat 是 Agent 和 Build 共用的 Codex 式执行 transcript。

允许的普通 block：

1. `UserMessage`
2. `AssistantMessage`
3. `BrowserAction`
4. `ProgramChange`
5. `Interaction`
6. `Artifact`
7. `SystemNotice`

禁止普通模式出现：

- raw ToolCall；
- Step；
- selector/ref；
- JSON args/result；
- duration；
- session/run/continuation id；
- chain-of-thought。

### 10.1 Streaming Assistant Message

一个 Assistant Message 在 DOM 中持续增长：

```text
Agent
我先确认当前订单，然后修改自动化里的提交条件……▌
```

text delta 不产生多个 timeline rows。

### 10.2 ProgramChange

Build 中 Agent 改 source 后，Chat 显示轻量 change block：

```text
Program changed
Invoice Automation

+ 遍历全部分页
+ 下载失败使用 Relogin

[View diff] [Open Script]
```

这不是 source 的替代品。

---

## 11. Semantic Browser Action

Agent/Build/Test Run 中，用户可见网页 effect 统一投影为语义动作：

```text
打开    [下载中心]
填写    [搜索框]  “CatOS”
选择    [配送方式]  “次日达”
提交    [订单 #A19382]
```

Observation 默认静默：

- snapshot；
- query/internal lookup；
- get_page_info；
- list_tabs；
- DOM/a11y inspection；
- target resolve；
- candidate retry；
- automatic verification reads。

### 11.1 Action grouping

一组内部 primitive 可以投影成一个业务动作：

```text
focus -> fill -> blur -> snapshot -> verify
```

只显示：

```text
填写 [配送地址]
```

同一 `presentationActionId` 从 started 到 finished 更新同一 block，不生成 start/finish 两行。

### 11.2 Business semantic first

优先级：

```text
Entity Rules / business symbol
    > accessibility role/name
    > visible page label
    > generic element description
```

绝不默认回退到 selector/ref 作为产品文案。

---

## 12. Entity Reference

Entity 是 Program / Chat / Run 与真实网页之间的公共锚点。

Entity Reference 至少包含内部不可见 identity 和产品可见语义：

```text
label
kind
page/tab identity
business context
locatable state
```

用户看到的是：

```text
[订单 #A19382]
[配送地址]
[提交订单]
```

不是 runtime ref。

---

## 13. 页面高亮：四角框定

Entity 定位采用 **corner brackets**，不使用整圈 outline、背景蒙层或大面积 halo。

```text
┌─                                      ─┐

             page content

└─                                      ─┘
```

四角短线包围目标 bounding box，中间完全透明。

### 13.1 视觉要求

- 4 个独立 corner；
- 每角只沿水平/垂直延伸短距离；
- 不覆盖正文；
- 不填充背景；
- 不改变目标元素 style；
- 不触发 layout/reflow；
- 不抢 focus；
- 不拦截 pointer event；
- highlight overlay 带 snapshot-ignore；
- reduced-motion 下不做脉冲动画。

### 13.2 Running action

执行动作前：

1. resolve Entity target；
2. 必要时 scroll into view；
3. 显示四角；
4. 短暂定位；
5. 执行 effect；
6. 成功后短暂保持/淡出。

默认时间可以参考现有 replay `highlightBeforeActionMs`，但视觉实现替换为 corner overlay。

### 13.3 Transcript/Editor -> Page

- hover Entity：临时四角框定，不滚动；
- click Entity：允许切到对应 browser tab、scroll into view、四角框定；
- click 绝不触发原页面 action；
- stale Entity 保留文字，但显示“当前页面无法定位”。

### 13.4 Page -> Program

用户显式选择/检查网页 Entity 时可以看到：

```text
Used by current Automation
  query OrdersTable
  submit SubmitOrder
```

点击引用跳到 Script source range。

---

# Part III — Run

## 14. Run 是 runtime document

Run 不和 Agent/Build 对称为 composer mode。

正式运行一个 Automation revision 时创建 Run Instance，并打开 Run tab：

```text
[Script] [Chat] [Run: Monthly Invoice]
```

Run 的一等上下文是：

```text
Automation revision + input + runtime state + effect journal
```

而不是 conversation。

---

## 15. Run tab

Run tab 是结构化任务状态面板：

```text
Monthly Invoice
revision 17 · Running

Input
  Month: 2026-08

Execution
✓ Prepare
● Process vendors                       17 / 43
    Current: Huawei
    ✓ Login
    ● Download invoices
    ○ Reconcile
○ Generate report

Recovery
  none active

Outputs
  128 files
  3 exceptions

[Pause] [Stop]
```

### 15.1 Run 显示真实 Program structure

Run tree 必须来自编译后 Program 的可映射节点，而不是 tool call 列表。

节点可以是：

- sequence/stage；
- loop/foreach；
- branch；
- parallel group；
- Procedure call；
- transaction；
- Recovery；
- HITL barrier；
- output。

### 15.2 真实进度

只有存在真实 denominator 时显示：

```text
17 / 43 suppliers
3 / 8 pages
128 / 128 invoices
```

允许：

- Program 已知静态节点完成度；
- collection cardinality 已实际查询得到；
- bounded retry count；
- backend 明确产生的业务进度。

禁止：

- tool call count；
- elapsed-time guess；
- 模型估算百分比；
- indeterminate progress bar 伪装进度。

未知分母时只显示当前 Program node 和状态。

### 15.3 Current object

循环执行时 Run 明确显示当前业务对象：

```text
Process vendors  17 / 43
Current: Huawei
```

如果对象可定位到当前页面，对应 Entity 使用四角框定。

### 15.4 Run -> Script

点击 Run node：

- 打开/切换 Script；
- 定位对应 DSL source range / Procedure definition；
- 不改变 Run 状态。

这相当于 runtime stack -> source navigation。

### 15.5 Run controls

- Pause：在安全 effect boundary 暂停；
- Resume：从保留 runtime state 继续；
- Stop：显式取消；
- HITL：在当前阻塞 Program node 处呈现；
- 关闭 Run tab 不等于 Stop。

---

## 16. Build Test Run vs Formal Run

Build 中的 Test Run 用于验证未保存 Draft，不等于正式 Run。

### Test Run

- 绑定 Draft revision；
- 目标是发现 Program/Entity/Recovery 问题；
- 结果默认回到 Build repair loop；
- 可以在 Chat 中产生 Browser Action/Validation；
- 可打开临时 Test Run state，但不进入正式 Run History。

### Formal Run

- 必须绑定明确、冻结的 Automation revision；
- 使用 Run tab；
- 形成独立 Run Instance；
- 保存 inputs/outcome/effect journal/report metadata；
- 可以被历史重新打开观察。

---

## 17. HITL

HITL 是执行边界，不是独立页面。

### Agent / Build

Interaction 作为 Chat inline block：

- Approval；
- Clarification；
- Recovery decision；
- Takeover / Teach / Annotate guidance。

### Run

Interaction 在 Run tab 当前阻塞 Program node 下突出显示，同时 Chat 可收到 attention notice。

例如：

```text
● Submit order
  ⚠ Approval required

  Submit [Order #A19382]
  This action cannot be undone.

  [Approve] [Deny]
```

如果 interaction 绑定 Entity，则左侧网页持续四角框定 pending target。

Deny 不等于 Stop。

---

## 18. Transaction / Recovery 的产品映射

底层模型：

```text
query -> compute -> transact -> commit / rollback
```

普通 UI 不强制显示这些术语，但 Program/Run 能表达其真实结构。

例如 DSL/Program：

```text
transact SubmitOrder
├─ query current state
├─ fill values
├─ submit
└─ verify

recover with RestoreOrder
```

Run：

```text
Submit order
  ✓ Prepare values
  ● Submit
  ○ Verify

Recovery
  Ready: RestoreOrder
```

发生恢复：

```text
↻ Restoring pre-submit state
✓ Recovered
● Retry Submit order
```

raw Step/effect trace 只在 Developer Mode。

---

## 19. No Welcome / No Library / No Result Page

### 19.1 无 Welcome page

第一次打开 Workbench：

```text
[Script] [Chat]
```

- Chat 为空，Composer 可立即输入；
- Script 显示最小 `No automation open` editor state；
- 不出现 hero、教程卡、New Task 页面。

### 19.2 无 Library page

资源通过：

- command palette；
- Open Resource；
- symbol navigation；
- Recent；
- references；
- Agent link

打开成 document tab。

### 19.3 无 Result page

Agent turn 完成：final Assistant Message 留在 Chat，Composer 可继续输入。

Build 完成：Script 保留，显示 saved/dirty/validation state。

Run 完成：Run tab 原地变成 Completed/Failed/Stopped，保留结构、outputs、failure/recovery summary。

不跳转到另一个 Result 页面。

---

## 20. History / Recent

History 是 reopen 能力，不是主导航页。

### Automation

- Recent Automations；
- revisions；
- Script tab reopen。

### Chat

- 最近 Agent conversations/turns；
- reopen 为 Chat transcript。

### Run

- Recent Run Instances；
- reopen 为 read-only Run tab。

入口：

- command palette；
- tab overflow/recent；
- contextual `Open previous run`；
- Developer Mode 可提供更完整索引。

---

## 21. Developer Mode

Developer Mode 通过 `⋯` 显式进入。

它可以打开额外 developer documents/panels：

- raw DSL compile IR；
- Step；
- tool calls；
- trace；
- selector/ref；
- effect journal；
- checkpoint/savepoint；
- session/run/continuation ids；
- provider/model；
- raw report/log。

Developer Mode 不改变普通 Workbench 的 canonical state，也不让 raw JSON 渗入普通 Script/Chat/Run。

---

## 22. Keyboard / Focus

建议基础快捷键：

- `Ctrl/Cmd+P`：Open document/resource/automation/run；
- `Ctrl/Cmd+1`：Script；
- `Ctrl/Cmd+2`：Chat；
- `Ctrl/Cmd+Enter`：从 Script Test Run / 在 Composer Send（按 focus context）；
- `F12` 或产品定义快捷键：Go to Definition；
- `Esc`：关闭临时 overlay/popover；再次 Esc 可 collapse Workbench，但绝不 Stop Run/Agent。

Focus 原则：

- streaming output 不抢 focus；
- page highlight 不抢 focus；
- Run/HITL attention 不自动把光标从网页输入框移走；
- 用户显式打开 Script 时才把 focus 放到 editor。

---

## 23. Responsive / space policy

Workbench 的空间优先级：

1. Browser World 必须保持可读和可操作；
2. Workbench 通过 tabs 复用空间；
3. 高密度 Script 编辑由用户手工拖宽；
4. 完整 Automation Overview 使用临时 overlay；
5. 不增加第二永久 pane。

窄 viewport 时 Workbench 可以覆盖更大比例页面，但仍维持 Page + Workbench 的二元模型。

---

## 24. Projection contract

普通 UI 接受的主要 product projection：

### Chat

```text
UserMessage
AssistantMessageStarted / Delta / Finished
BrowserActionStarted / Finished
ProgramChange
InteractionRequested / Resolved
Artifact
SystemNotice
```

### Script

```text
AutomationDocument
sourceRevision
savedRevision
diagnostics
symbols
sourcePatch
compileState
```

### Run

```text
RunInstance
automationRevision
status
programNodes
currentNode
currentObject
progress?
interaction?
recovery?
outputs
outcome?
```

### Entity

```text
EntityReference
resolve/highlight/reveal capability
page identity
business semantics
```

Frontend 不从 raw tool names 猜 BrowserAction，也不从 Step 数量猜 Run progress。

---

## 25. 当前实现迁移

当前产品仍存在这些与目标 Workbench 不一致的实现：

1. task-centric Home/Task/History/Product surface 概念仍较重；
2. 当前 task UI 可以暴露 tool-oriented timeline；
3. Script 尚未成为产品主编辑器；
4. Agent 修改 Program 尚未形成 source patch-first contract；
5. DSL 缺专用 Tree-sitter/language intelligence；
6. Entity highlight 当前 locator/replay 实现是整圈 outline，需要改为四角 overlay；
7. Procedure/Recovery/Page Knowledge 仍主要通过独立 UI/Library 心智组织；
8. Run 缺 Program-node-driven structured state projection；
9. Build Test Run 与 Formal Run 产品边界尚未建立；
10. Welcome/Home/Library/Result 等旧 IA 需要从产品 shell 移除。

---

## 26. 实施顺序

1. **Workbench shell**：固定 Page + right Workbench，top document tabs + bottom shared composer；移除 Welcome/Home 顶层路径。
2. **Script/Chat 基础**：Automation DSL Source editor 成为 canonical Build surface；Chat 改成 streaming Assistant + semantic BrowserAction。
3. **Source patch loop**：Agent Build 修改真实 source，compile diagnostics、diff、revision、Test Run 闭环。
4. **Entity bridge**：symbol/action/entity 统一引用；页面四角框定；Script/Chat/Run <-> Page 双向 reveal。
5. **Run document**：formal revision -> Run Instance；Program node、真实 iteration progress、HITL、Recovery、outputs。
6. **Resource documents**：Procedure/Recovery/Page Knowledge tabs；Teach/Annotate 归位为 resource authoring operation。
7. **Language intelligence**：Tree-sitter、symbols、structural selection/patch、go-to-definition/find references。
8. **Transaction debugger**：Developer Mode 中把 Program node、effect journal、checkpoint/rollback 与 source/page 联动。

---

## 27. 验收标准

普通用户无需理解内部 runtime，即可：

1. 打开任意网页后立即看到固定 Workbench，而不是 Welcome 页面；
2. 在底部 Composer 直接 Ask/Act；
3. 切 Chat 看到 Codex 式流式 Agent，而不是 Tool Timeline；
4. 切 Script 直接阅读和编辑真实 Automation DSL Source；
5. 用 Build 指令让 Agent 修改 Source，并在 Script 中看到真实 patch/diagnostics；
6. Test Run Draft 后根据网页证据继续修改 Program；
7. 点击 DSL Entity symbol 时左侧网页用四角框定目标；
8. 点击 Chat/Run Entity 时定位真实页面但绝不误触业务动作；
9. 从 Procedure/Recovery/Page Knowledge symbol 直接打开对应 resource tab；
10. Teach/Annotate 只作为资源创建/修复手段出现；
11. 正式运行 Automation revision 后自动出现 Run tab；
12. Run 显示 Program structure、current object 和真实可度量进度；
13. Run 节点可以跳回 Script source；
14. HITL 明确绑定当前 Program node/Entity；
15. 完成后 Chat/Script/Run 都原地保留，不跳 Result 页面；
16. 普通模式从不出现 raw JSON/tool/Step/selector/ref/duration；
17. 调试人员仍能从 Developer Mode 进入完整 trace/runtime 视图。

---

## 28. 核心不变量

- **W1** 产品永久布局只有 Browser World + Workbench。
- **W2** Workbench 用 document tabs 复用空间，不建立 IDE 三栏。
- **W3** 没有 Welcome/Home/Library/Result 作为主产品页面。
- **W4** Automation DSL Source 是 Build 的 canonical state。
- **W5** Agent 修改 Automation 必须最终成为 Source patch。
- **W6** Agent / Build 是 Composer interaction mode；Run 是 runtime document。
- **W7** Script / Chat 是默认核心 document；Run/Resource 按需打开。
- **W8** Procedure/Recovery/Page Knowledge 是可引用 resource，不是顶层模式。
- **W9** Teach/Annotate 是 resource authoring operation，不是产品主导航。
- **W10** Raw tool/JSON/Step/selector 不进入普通 UI。
- **W11** Entity 是 Source/Chat/Run 与真实页面之间的公共锚点。
- **W12** Entity 页面呈现只使用不遮挡内容的四角框定。
- **W13** Run 进度只来自真实 Program/runtime denominator。
- **W14** Formal Run 必须绑定冻结的 Automation revision。
- **W15** Program before Act 是 Build 默认纪律。
- **W16** 一个 workspace 同时只有一个 browser mutation owner。
