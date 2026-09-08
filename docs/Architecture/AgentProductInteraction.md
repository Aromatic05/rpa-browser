# Browser Automation Workbench 产品交互规范

Status: Current product contract. 本文定义 rpa-browser 的产品语义、Agent/Build 交互边界、Automation Program、Run Instance、HITL、workspace ownership 和跨文档 projection contract。

UI authority 见 [AgentProductUI.md](./AgentProductUI.md)。Automation 资产与运行层级见 [AutomationModel.md](./AutomationModel.md)。

---

## 1. 产品心智模型

rpa-browser 是一个 **Browser Automation Workbench**，不是 Task Dashboard，也不是普通网页 Copilot。

永久产品空间：

```text
Browser World | Automation Workbench
```

Workbench 内：

- **Agent**：Composer interaction mode，Ask + Act；
- **Build**：Composer interaction mode，创建/修改 Automation DSL Source；
- **Run**：Composer interaction mode + runtime document。mode 决定“如何启动/控制运行”，Run document 决定“如何观察运行”。

这三者不再被做成三个互斥产品页面。

### 1.1 Agent

主要上下文是当前 Browser World。

用户可以：

- 问当前页面；
- 让 Agent 完成一次性浏览器任务；
- 在有副作用的边界参与 HITL；
- 把有价值的一次性工作转入 Build 固化。

Ask 和 Act 是同一种 Agent 能力，不拆模式。

### 1.2 Build

主要上下文是 **Automation DSL Source**。

用户与 Agent 共同：

- 创建 Program；
- 编辑 Program；
- 引用 Procedure / Recovery / Page Knowledge；
- 编译/校验；
- Test Run；
- 根据真实网页 evidence 修 Program；
- 显式保存 revision。

Build 的默认纪律是 **Program before Act**。

### 1.3 Run

Run 不是第三种聊天人格，但它是第三种明确的 Composer mode。

它是：

```text
Frozen Automation Revision
+ Inputs
+ Runtime State
+ Effect Journal
= Run Instance
```

Run 关注：

- Program node；
- iteration；
- current business object；
- transaction/recovery；
- HITL；
- outputs/outcome。

Run mode 的输入只用于：

- 绑定 Automation inputs；
- 指定本次运行上下文；
- start / pause / resume / stop / rerun；

它不重新让 Agent 规划一次任务。Run 启动时自动冻结**当前 editor buffer**为不可变 run revision，不要求用户先点击 Save。

---

## 2. 一等公民与领域对象

### 2.1 Automation Program / DSL Source

Automation Agent 的一等公民是 **Automation DSL Source**，对应 Coding Agent 的 source file。

Source 是 canonical state：

```text
DSL Source
    ↓ parse
Syntax Tree
    ↓ link / normalize / validate
Executable Program
    ↓ freeze revision
Run Instance
```

以下都是派生物，不得成为第二套真相：

- Automation Plan；
- Outline；
- AST；
- graph；
- UI card；
- compiled IR；
- Run tree。

### 2.2 Automation

Automation 是用户拥有的持久程序资产：

```text
Automation
├─ DSL Source
├─ metadata
├─ references
├─ revisions
└─ compiled/validated artifacts (derived)
```

### 2.3 Resource

Program 可引用资源：

- **Procedure**：可复用业务子程序；
- **Recovery**：已知失败状态下的恢复程序；
- **Page Knowledge**：Entity Rules / SemanticBindings；
- **Demonstration**：人类示例/evidence，可用于派生或修复程序。

Resource 是可引用、可打开、可编辑、可版本化对象。

Teach / Annotate 是创建或修改 Resource 的 authoring operation，不是顶层产品 mode。

### 2.4 Agent Conversation

Agent/Build 共用的用户可见 transcript。

它是执行/编程交流历史，不是 Automation canonical state。

### 2.5 Run Instance

一次正式 Automation revision 的执行实例。

至少包含：

- automation revision；
- inputs；
- lifecycle；
- current Program node；
- iteration state；
- current Entity/business object；
- effect/recovery summary；
- HITL；
- outputs/outcome；
- report/trace reference。

### 2.6 Entity

Browser World 中的业务对象或交互对象。

Entity 是以下三者之间的公共锚点：

```text
Program Symbol / Browser Action / Run Node
                    ↕
                  Entity
                    ↕
               Real Web Page
```

例如：

- OrdersTable；
- 配送地址；
- 提交订单；
- 订单 #A19382；
- 供应商“华为云”。

---

## 3. Agent interaction mode

Agent 面向一次性目标。

### 3.1 主循环

```text
Goal
  ↓
observe World
  ↓
reason/decide internally
  ↓
semantic Browser Action or answer
  ↓
observe result
  ↓
continue / HITL / finish
```

用户界面只投影：

- User Message；
- Assistant Message；
- Tool Call（默认折叠、语义化、脱敏）；
- semantic Browser Action；
- Interaction；
- Artifact；
- System Notice。

不投影 chain-of-thought、raw selector/ref、credential、opaque transport id。Tool Call 本身允许展示；raw args/result 只在 Developer Mode 中出现。

### 3.2 Observation projection

下列低层 observation 默认合并为折叠的 Tool Call group，而不是刷满 transcript：

- snapshot；
- internal query/inspection；
- get_page_info；
- list_tabs；
- DOM/a11y inspection；
- target resolve；
- candidate retry；
- automatic verification read。

Collapsed 示例：

```text
▸ Inspected current page · 4 tools
```

展开后可以看到经过脱敏的 tool 名称、semantic target、状态和有限结果摘要；不展示 selector/node id/credential。

### 3.3 Browser Action

有用户意义的 World effect 投影为：

```text
Verb + Entity + optional Value/Context
```

例如：

```text
打开 [下载中心]
填写 [搜索框] “CatOS”
选择 [配送方式] “次日达”
提交 [订单 #A19382]
```

一个 semantic action 可以包含多个内部 primitive/retry。

内部：

```text
resolve -> focus -> fill -> blur -> snapshot -> verify
```

产品：

```text
填写 [配送地址]
```

### 3.4 Completion

Agent turn 完成/失败/停止后：

- 不进入 Result 页面；
- transcript 原地保留；
- Composer 重新可用；
- final response/terminal notice 在原位置；
- 用户可以继续 Ask/Act，或转入 Build。

---

## 4. Build interaction mode

Build 的 primary artifact 是当前 Automation/Resource Source，而不是对话。

### 4.1 Program before Act

默认循环：

```text
Goal
  ↓
write/modify DSL Source
  ↓
parse/link/normalize/validate
  ↓
Test Run
  ↓
observe World/evidence
  ↓
repair Source
  ↓
repeat
```

大型自动化不能以“自由执行一遍，再事后神奇保存”为主要构建语义。

### 4.2 Source-first contract

Agent 对 Automation 的修改必须落实为 Source patch。

要求：

- patch 基于明确 source revision；
- 更新真实 Script/Resource document；
- patch 后立即 parse/validate；
- diagnostics 回到 Source range；
- concurrent user edit 产生 conflict，不静默覆盖；
- semantic change/diff 可以进入 Chat，但不能取代 Source。

### 4.3 Plan / Outline 是派生视图

Build 可以投影大型 Program 的：

- stage；
- sequence；
- branch；
- loop；
- parallel；
- Procedure call；
- Recovery edge；
- transaction；
- HITL barrier；
- input/output。

但所有这些必须来自真实 Program/AST，并可以定位回 Source。

Automation Plan 不是模型 todo，更不是 chain-of-thought。

### 4.4 Build Test Run

Test Run：

- 可以绑定 unsaved Draft revision；
- 允许真实 Browser effects；
- 必须进入 workspace mutation ownership；
- 目标是验证 Program，而不是形成正式运行记录；
- failure/evidence 默认回到 Build repair loop；
- Test Run 不进入 Formal Run History。

### 4.5 Save

保存 Automation 必须显式触发。

保存条件至少包括：

- Source revision 明确；
- parse/link/validate 成功，或产品允许明确保存 invalid draft；
- dependency references 可记录；
- 用户确认名称/目标 revision。

Agent 不能把“完成一次任务”当作隐式保存。

---

## 5. Resource authoring

### 5.1 Procedure

Procedure 是 DSL 可引用程序单元。

例如：

```text
use LoginSupplier(vendor)
```

支持：

- Go to Definition；
- Find References；
- Agent Build 修改；
- Teach 生成/重录实现；
- 直接 source editing。

### 5.2 Recovery

Recovery 也是可引用程序资源：

```text
recover with Relogin
```

它携带适用 trigger/policy 和可执行 body。

### 5.3 Page Knowledge

Page Knowledge 提供业务 Entity/symbol binding。

例如：

```text
orders = query OrdersTable
submit SubmitOrder
```

`OrdersTable` / `SubmitOrder` 可以 resolve 到当前网页 Entity。

### 5.4 Teach

Teach 是一种 Resource editing operation：

- Procedure Teach；
- Recovery Teach；
- Demonstration capture。

人类在 Browser World 中演示，产物进入可引用 Resource/Example，而不是产生一个独立产品“模式”。

### 5.5 Annotate

Annotate 是 Page Knowledge authoring operation。

当 Program symbol 无法稳定绑定或业务语义缺失时：

1. 进入 annotation capture；
2. 用户选择/确认业务对象；
3. 保存 Page Knowledge revision；
4. refresh SemanticBindings；
5. 回到当前 Build/Agent/Run continuation。

---

## 6. Run Instance

正式 Run 必须绑定冻结 Automation revision。

### 6.1 生命周期

建议产品 lifecycle：

```text
created
running
paused
waiting_for_user
completed
failed
cancelled
interrupted
```

### 6.2 Program-driven status

Run status 必须映射真实 Program structure，而不是 tool timeline。

可观察节点：

- stage/sequence；
- branch；
- loop；
- Procedure；
- transaction；
- Recovery；
- HITL barrier；
- output。

### 6.3 Progress

只有存在真实 denominator 才允许显示：

```text
17 / 43 suppliers
3 / 8 pages
128 / 128 invoices
```

真实 denominator 来源：

- 静态 Program structure；
- 实际查询得到的 collection cardinality；
- bounded retry；
- backend 明确业务进度。

禁止从 tool count、耗时、模型估算产生进度。

### 6.4 Current object

循环/集合任务必须尽量投影当前业务对象：

```text
Process vendors 17 / 43
Current: Huawei
```

可定位时 Entity 与 Browser World 四角框定联动。

### 6.5 Terminal

Run 终态原地保留：

- completed；
- failed；
- stopped；
- interrupted。

保留 Program state、outputs、failure/recovery summary。

不跳 Result page。

---

## 7. Composer 与上下文

Composer 永久属于 Workbench shell，而不是某个 Chat 页面。

### 7.1 Agent context

Agent mode 默认绑定：

- current browser page；
- selected Entity；
- current Workbench document（可作为辅助）；
- explicit attachment/context。

### 7.2 Build context

Build mode 默认绑定：

- active Automation/Resource Source；
- source revision；
- current syntax node/selection；
- diagnostics；
- relevant Entity/Page；
- dependency symbols。

### 7.3 Run context

用户可以在 Run document 打开时继续向 Composer 提问：

- “为什么卡在这里？”
- “这个失败是什么？”
- “把这个问题修到 Automation 里。”

Ask 不等于 mutation。

如果用户要求修改 Program，进入 Build context；如果 Run 仍持有 mutation ownership，修改可以编辑 Source，但 Test Run/Agent World mutation 必须遵守 ownership guard。

---

## 8. Interaction mode / document 转换

### 8.1 Agent -> Build

当用户要求固化：

- “把这个做成自动化”；
- “以后每天都这么处理”；
- “把刚才流程写成 Program”。

转换：

```text
Agent evidence/context
    ↓
create/open Automation Draft
    ↓
Build mode
    ↓
write real DSL Source
```

历史 Agent Browser Actions 可以作为 evidence，但不能直接冒充 Program source。

### 8.2 Build -> Formal Run

前提：

- Automation revision 已保存/冻结；
- inputs 可满足；
- validation 达到运行要求。

创建独立 Run Instance。

### 8.3 Run -> Build

Run failure 或用户提出修改：

- 保留 Run evidence；
- 打开对应 Script/Resource source range；
- Build mode 创建新 Draft revision；
- Formal Run 仍绑定原 revision，不被热修改。

### 8.4 Run -> Agent

用户只想临时调查/处理当前页面时，可用 Agent mode；但 Run mutation ownership 未释放时 Agent 不得并发修改 Browser World。

---

## 9. HITL

HITL 是 Program/Agent execution boundary，不是独立页面。

支持：

- Approval；
- Clarification；
- Recovery Decision；
- Manual Takeover；
- Teach/Annotate guidance。

### 9.1 Approval

不可逆/高风险 effect：

```text
pending effect
  ↓
approval requested
  ↓
waiting_for_user
```

Interaction 必须说明：

- semantic action；
- Entity；
- consequence/risk；
- necessary evidence。

Approve：跨越**同一个 exact effect barrier**。

Deny：把结构化拒绝返回 Agent control continuation，**不能等价于 Stop/Cancel**。

### 9.2 Denial

Deny 后同一控制 lineage 可以：

- 选择替代路径；
- 询问用户；
- 修改 Program（Build/Test Run 场景）；
- 明确失败。

被拒绝的 effect 绝不能先执行再通知模型。

### 9.3 Clarification

Clarification 使用 bounded schema；answer 经验证后进入同一 Agent/Run control continuation。

### 9.4 Recovery Decision

只展示 backend 真正提供的 recovery option。

普通产品显示业务含义，不显示 debugger command/raw trace。

### 9.5 Takeover / Guidance

Agent/Run mutation 暂停，人类可以：

- manual operate；
- Teach；
- Annotate。

Return Control 后必须 fresh observe + semantic refresh + replan/continue；不能继续使用人类操作前的 stale effect assumptions。

---

## 10. Workspace mutation ownership

一个 workspace 同时只能有一个 Browser mutation owner。

Owner 可以是：

```text
agent turn
build test run
formal run instance
teach capture
annotate capture/save
replay
```

### 10.1 Read vs mutate

Workbench document editing 本身不是 Browser mutation。

因此 Formal Run 运行时：

- 用户仍可以查看/编辑 Script Draft；
- 可以 Ask Agent 解释；
- 不能启动另一个 Agent Act/Test Run 去并发改变同一 Browser World。

### 10.2 Waiting ownership

Run/Agent 在 HITL waiting 时，仍保留高层 activity reservation，防止另一个执行偷偷接管 World。

底层 execution lock 可以释放，但产品 ownership 不能消失。

### 10.3 Human control

Takeover 时 owner 仍属于原 activity lineage，只是 `humanControl=active`。

Return Control 后重新获取可执行 mutation authority。

---

## 11. Transaction / Recovery 语义

底层统一模型：

```text
query -> compute -> transact -> commit / rollback
```

产品不需要每次都暴露术语，但 Program/Run 必须保留可映射结构。

### 11.1 Transaction boundary

Program transaction 是：

- effect grouping；
- HITL boundary；
- checkpoint/savepoint context；
- failure/recovery context；
- Run node。

### 11.2 Automatic recovery

可证明安全、确定性的恢复应先自动完成：

- refresh target；
- re-resolve Entity；
- retry bounded operation；
- compensatable rollback；
- applicable taught Recovery。

只有遇到：

- 语义歧义；
- 不可逆后果；
- recovery exhausted；
- 缺少用户信息

才升级 HITL。

---

## 12. Entity 与页面联动

### 12.1 Entity reference

普通 product projection 传递 semantic Entity Reference，不传 selector/ref 给 UI。

### 12.2 Highlight

目标页面高亮采用**四角框定**：

- 中间透明；
- 不覆盖文字；
- 不改变元素 style；
- 不 reflow；
- pointer-events none；
- snapshot-ignore；
- 不抢 focus。

### 12.3 Source -> Page

DSL Entity symbol hover/click：

- resolve semantic binding；
- reveal/highlight real Entity；
- stale 时只降级定位能力，不破坏 Source。

### 12.4 Chat/Run -> Page

Browser Action / current Run object 使用同一 Entity identity/highlight protocol。

### 12.5 Page -> Source

用户显式选择 Entity 时可请求：

```text
find references in current Automation
```

返回真实 Source symbol/range。

---

## 13. Product projection contract

Backend -> Workbench 应输出产品级 projection，而不是 raw runtime mirror。

### 13.1 Chat projection

```text
user_message
assistant_message_started
assistant_message_delta
assistant_message_finished
browser_action_started
browser_action_finished
program_change
interaction_requested
interaction_resolved
artifact
system_notice
```

实现命名时不得保留上面示意中的空格；这里表达的是语义类别。

关键约束：

- Observation 不产生普通 Chat event；
- raw tool start/finish 不直接进入 product projection；
- semantic BrowserAction 在 backend/runtime projection 层产生；
- one `presentationActionId` 更新同一 action；
- reconnect 使用 monotonic seq + snapshot/afterSeq。

### 13.2 Script projection

```text
AutomationDocument
sourceRevision
savedRevision
dirty
compileState
diagnostics
symbols
references
sourcePatch
```

### 13.3 Run projection

```text
RunInstance
automationRevision
status
programTree
currentNode
currentObject
progress?
interaction?
recovery?
outputs
outcome?
```

### 13.4 Resource projection

```text
ResourceDocument
kind
source/bindings
revision
references
diagnostics
```

---

## 14. Continuation contract

至少区分：

### Execution continuation

用于 exact deterministic barrier，例如已批准的不可逆 effect。

### Agent control continuation

用于：

- denial；
- clarification；
- recovery choice/result；
- takeover return；
- Teach/Annotate result；
- Test Run evidence -> Build repair。

不能用一个无输入的 DSL `resume()` 假装完成全部 Agent continuation。

---

## 15. Connectivity / durability

### 15.1 Workbench reconnect

Extension/panel reload 后：

- 恢复 open documents；
- 恢复 dirty Script/Resource draft；
- reattach active Run/Agent continuation（若 backend 仍存在）；
- 恢复 last known transcript/run projection；
- 发现 seq gap 时 refresh snapshot，不猜状态。

### 15.2 Service restart

当前 durability 需要按对象区分：

- **Agent retained Program continuation**：已有版本化 WorkspaceContinuation image，可在 restart 后校验 live World 再 rehydrate；没有合法 image 的旧 running Session 必须变成 `interrupted`，不能伪 Resume。
- **Workbench Chat**：已有 filesystem event-log durability，可重放 branch/turn/block。
- **Workflow Source / Procedure / Recovery / Page Knowledge**：由 Workflow artifact 持久化。
- **Workbench-native AutomationRun**：ordered event log 与 frozen launch spec 已 filesystem 持久化；backend restart 后可重建历史 Run。旧进程的 live debugger execution 不可伪恢复，非终态 Run 会追加 `RUN_RUNTIME_INTERRUPTED` 后进入失败历史；historical Restart 使用原 frozen source/input/breakpoints 创建新 runId。
- **Program/Resource dirty draft**：Program、Procedure/Recovery 与 Untitled Script 已使用 Workspace-scoped filesystem `WorkbenchDraftStorage`；dirty source、原 persisted revision/source 与必要 resolve metadata 可跨 backend restart 恢复，之后 Save 仍以原 CAS base 检测外部 artifact 修改。具体哪些 document 当前处于 open、Resource 的临时 documentId 属于 runtime/view state，不等于 draft 数据本身。

### 15.3 Remaining durability target

仍需要继续收敛：

- Workbench-native AutomationRun history retention / cleanup policy；
- Run pending interaction/control state 与 retained execution 的统一 reload contract；
- activity reservation 的跨进程恢复策略；
- open Workbench document/draft 的明确跨进程 retention policy。

---

## 16. History / persistence

History 是 reopen 能力，不是主页面。

| 对象 | 持久化 | 打开方式 |
| --- | --- | --- |
| Automation Source | yes（Workflow artifact + current semantic revision） | Script document |
| Automation revision history | not yet independent history store | Script / future history surface |
| Procedure/Recovery | yes（current artifact） | Resource document |
| Page Knowledge | yes（current artifact） | Resource document |
| Agent native conversation / Chat | yes（Pi session tree + Chat event log，按 retention） | Chat document/recent |
| Formal Workbench Run Instance | yes（filesystem event log + frozen launch spec；非终态 restart 后 truthful terminalization） | Run document / history / Restart |
| Test Run evidence | process/debug scoped | Build evidence |
| Agent raw report | policy/session storage | Developer Mode |

Agent history、Automation revisions、Run history 不混成一个“Task History”。

---

## 17. Developer Mode

普通 Workbench 直接显示 DSL Source，但以下内容仍只属于 Developer Mode：

- normalized/linked IR；
- Step IR；
- raw tool calls；
- selector/ref；
- trace；
- raw effect journal；
- checkpoint/savepoint internals；
- session/run/continuation ids；
- provider/model；
- raw report/log；
- AST JSON/debug dump。

Tree-sitter/AST 可以服务普通 Script editor，但不能以 JSON dump 作为普通编辑界面。

---

## 18. 当前实现状态与剩余差距

旧版 gap list 中的 Workbench shell、persistent Chat、Script editor、Build proposal/CAS、Tree-sitter language service、四角 Entity reveal、Resource documents、Teach/Annotate authoring、AutomationRun backend durability/runtime、Program tree/iteration projection、typed Agent control continuation 都已经有当前实现与回归测试。**Formal AutomationRun 的 frontend reload/Recent Run projection 仍未闭环**：backend durable Run 已存在，但 Extension reload 尚未从 authoritative Run projection reattach unseen active Run，Recent Run 也仍需从 legacy Task history 迁到 Workbench-native Run history。

当前明确剩余差距：

1. **Formal Run frontend reattach/history**：backend `AutomationRun` event log / frozen launch spec / restart reconstruction 已落地；Extension 必须从 authoritative active Run projection 在 reload 后 rebind Run document，并让 Recent Run 直接读取 Workbench-native Run summary/history + `getRun(runId)`，不能继续使用 legacy Task history。
2. **Run retention**：尚缺明确 max-age/max-count/cleanup policy，不能在未定义产品策略时自动删历史；retention 与高频 snapshot payload 必须分离，不能因为 retention 未定就每次 heartbeat 携带全部历史 Run。
3. **Open-document reconstruction**：dirty Program/Procedure/Recovery/Untitled source 已 filesystem durable；尚未把 backend restart 前的“哪些 document 正处于 open、临时 Resource documentId/视图选择”定义成独立恢复 contract。数据安全与 view/session restoration 必须分开描述。
4. **Structural editing**：Tree-sitter 已有 symbol/navigation/rename/folding/completion，Build proposal 也有 source CAS；更深的 syntax-node structural patch/refactor 仍可继续推进。
5. **Transaction debugger UI**：retained debugger/rollback/rewind/patch/recompute 后端能力已存在，普通 Developer surface 还没有把完整 effect journal/savepoint/transaction graph 产品化。
6. **Extension internal boundary**：Agent backend 已完成 `@rpa/workbench` / `@rpa/workflow` / `@rpa/authoring` 等 package ownership 收口；`packages/extension/workbench` 与 content/product bridge 的进一步内部整理属于 Extension 侧，不再以“抽 backend package”为目标。

Active-turn amendment 已落地为独立 typed contract：`SessionManager.amend` 使用 Pi steer primitive，Workbench `chatAmend` 只接受当前 running turn，并把接受后的 amendment 追加到同一 durable Chat turn；Product transport 也有独立 `chatAmend` verb，不能退化成新的 `chatAppendUser` turn。

---

## 19. 后续实施顺序

1. **Run history retention**：在现有 durable event/launch storage 与 reload/provenance 之上定义 retention/cleanup policy。
2. **Open-document restart semantics**：在现有 durable draft + revision CAS 上，明确是否需要恢复 backend restart 前的 open-document/view identity；不要重复实现 draft journal。
3. **Structural editing**：从现有 Tree-sitter language service 扩展到稳定 syntax-node patch/refactor。
4. **Transaction debugger productization**：把现有 retained debugger、WorldView、effect journal、savepoint/rollback 投影到 Developer document。

Backend package extraction 不再列为后续任务。已有 package 只有在出现新的真实 ownership defect 时才继续调整，不能因为存在一层目录或大文件就再次拆小 package。

---

## 20. 核心不变量

- **I1** Automation DSL Source 是 Build canonical state。
- **I2** Agent 修改 Automation 最终必须成为 Source patch。
- **I3** Agent / Build 是 Composer interaction mode；Run 是 runtime document。
- **I4** Ask 和 Act 都属于 Agent。
- **I5** Run 必须绑定冻结 Automation revision；运行中不能被 Draft 热修改。
- **I6** Program before Act 是 Build 默认纪律。
- **I7** Plan/Outline/AST/Run tree 都是 Source/Program 派生视图，不是第二套真相。
- **I8** Procedure/Recovery/Page Knowledge 是可引用 Resource。
- **I9** Teach/Annotate 是 Resource authoring operation，不是顶层 mode。
- **I10** Raw tool/JSON/Step/selector 不进入普通 Chat/Run UI。
- **I11** 有用户意义的浏览器 effect 以 semantic BrowserAction(Entity) 呈现。
- **I12** Entity 是 Source/Chat/Run 与真实 Page 的公共锚点。
- **I13** 页面高亮采用不遮挡内容的四角框定。
- **I14** Run progress 只能来自真实 Program/runtime denominator。
- **I15** Deny 永远不等于 Stop；被拒绝 effect 不得执行。
- **I16** 一个 workspace 同时只有一个 Browser mutation owner。
- **I17** 完成/失败不跳独立 Result 页面；原 document 原地 settle。
- **I18** Automation 保存由用户显式触发。
