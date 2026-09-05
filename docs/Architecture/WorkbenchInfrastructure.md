# Browser Automation Workbench 基础设施清单

Status: Current-source audit. 本文按当前代码核查 Browser Automation Workbench 所依赖的基础设施，区分“已具备”“已有底座但仍需产品化”“缺失/需要新建”。产品语义以 [AgentProductInteraction.md](./AgentProductInteraction.md) 和 [AgentProductUI.md](./AgentProductUI.md) 为准，Automation/DSL 运行模型以 [AutomationModel.md](./AutomationModel.md) 为准。

## 1. 状态定义

- **Ready**：当前实现已经具备稳定 runtime/contract，可直接被 Workbench 复用。
- **Partial**：关键底座已存在，但还缺 Workbench-facing contract、projection 或 UI。
- **Missing**：当前没有对应的一等基础设施，需要新建。

本文是实施清单，不重新定义 DSL、Entity Rules、Procedure/Recovery 或产品交互语义。

## 2. 总体结论

当前项目的执行内核已经明显领先于产品层：DSL、Program-before-Act、Entity Rules、Procedure/Recovery、run closure、effect journal、transaction、rollback/rewind、debug execution、continuation、revision/CAS 等基础设施已经存在。

Workbench 的主要缺口集中在三层：

1. **Document / Editor layer**：Script、Chat、Run、Resource document，以及 editor-facing language service；
2. **Product projection layer**：Semantic Browser Action、EntityRef、Run projection、Chat transcript；
3. **Workbench shell layer**：document tabs、shared Composer、resource documents、Run/Debug UI。

因此当前工作的重点不是重写 Automation runtime，而是把现有 runtime 能力提升成稳定的 Workbench 产品 contract。

## 3. 基础设施清单

| 基础设施 | 状态 | 当前能力 | Workbench 还需要什么 |
| --- | --- | --- | --- |
| Automation DSL Source | Ready | `.dsl` 是真实持久源码 | 直接作为 Script document canonical source |
| DSL AST | Ready | `if/for/query/compute/action/checkpoint/entity` 等正式 AST | 与 editor CST/symbol 建映射 |
| DSL Parser | Partial | 手写 parser 可编译真实 DSL | incremental Tree-sitter parser |
| Source Map | Partial | statement path -> line/column range | token/symbol 级 range |
| Compiler pipeline | Ready | `parse -> link -> normalize -> validate` | editor/build service 直接调用 |
| Diagnostics | Partial | code/message/path | path -> 精确 source range、实时 diagnostics |
| Program-before-Act | Ready | Program-first Agent mutation 只能通过 DSL Program | Build 产品层接入 |
| Program execution | Ready | `agent.execute_program`、`runDslSource` | Formal Run service/product projection |
| Program patch | Partial | statement patch + materialize back to Source | structural patch / stable syntax-node identity |
| DSL persistence | Ready | `dsl.get/save/validate/run` | Workbench document API |
| Revision / CAS | Ready | artifact revision + `expectedRevision` | dirty/conflict UX |
| Workflow mutation lock | Ready | mutation lock + artifact snapshot/restore | 直接复用 |
| Automation catalog | Ready | workflow catalog + Program list/load | document/resource index |
| Dependency graph | Ready | 扫描 Procedure/Page Knowledge/resolve 引用 | Build/Run provenance projection |
| Frozen run closure | Ready | 执行前冻结 reachable Procedure/Page Knowledge/resolve closure | Product Run 记录 revision identity |
| Procedure | Ready | DSL body、持久化、调用、Teach | Resource document + symbol navigation |
| Recovery | Partial | 普通 runner 自动 Recovery 已存在 | Program-first retained Agent 接入 Workflow Recovery selector |
| Page Knowledge / Entity Rules | Ready | schema、semantic binding、DSL linker、runtime | Source symbol <-> Page Entity bridge |
| Annotate | Ready | Annotator Canvas 已存在 | 作为 Resource authoring operation 接入 Workbench |
| Teach | Ready | Procedure/Recovery/Demonstration recorder | 作为 Resource authoring operation 接入 Workbench |
| Effect semantics | Ready | reversible/compensatable/irreversible 从 Entity Rules 进入 DSL | HITL/Run/BrowserAction prominence |
| World precondition | Ready | effect 可绑定 observed World revision | 作为 Run/Agent execution guard |
| Effect journal | Ready | before/after WorldView + effect history | Run/Transaction debugger projection |
| Transaction | Ready | baseline/savepoint/commit/rollback | 产品化 |
| Rollback / rewind | Ready | retained debug execution 已支持 | Run/Developer UI |
| Debugger hooks | Ready | before/after statement/effect、failure、value provenance | ProductRun + Developer projection |
| Loop runtime state | Ready | `item/items/iteration` frame | 真进度，例如 `17 / 43` |
| Call stack | Ready | Program location 有 call stack | Run tree / source reveal |
| Program continuation | Ready | execution image 可序列化/rehydrate | Formal Run/Chat durability |
| Workspace execution ownership | Ready | agent/dsl/runner 等 execution lease | 与 Product activity reservation 收敛 |
| Pause / Resume / Stop | Partial | Agent 与 runner 均有控制能力 | Formal Run 统一控制接口 |
| Persistent execution state | Ready | metadata/report/continuation 持久化 | Run document projection/retention |
| Persistent Chat document | Missing | Session 不是多轮 Chat document | 新建 Chat/Transcript store |
| Assistant streaming | Partial | 已有 assistant output stream | message identity + start/delta/finish |
| Semantic Browser Action | Missing | 当前 product stream 仍可暴露 raw tool/effect | runtime-side semantic projection |
| Action retry coalescing | Missing | runtime 有 retry/recovery 信息 | `presentationActionId` 聚合 |
| Product EntityRef | Partial | runtime semantic Entity 已存在 | opaque product EntityRef contract |
| Entity reveal API | Missing | locator/runtime 能 resolve | hover/reveal/scroll/tab-switch 协议 |
| Page highlight | Partial | locator highlight + Annotator geometry 可复用 | 四角 overlay + EntityRef bridge |
| Workbench shell | Partial | 右侧 panel、resize、collapse、Shadow DOM | 从 surface router 改成 document shell |
| Document tabs | Missing | 当前实现仍以 product surface 为主 | Script/Chat/Run/Resource documents |
| Shared Composer | Partial | 当前有 Task composer | 提升为 Workbench 全局 Composer |
| Agent / Build interaction mode | Missing | 当前 Product 无正式 context model | Composer context + mode contract |
| Script editor | Missing | 无正式 DSL editor | CodeMirror/Monaco + document service |
| Tree-sitter | Missing | 无 DSL grammar/parser | editor CST/incremental parse |
| Language Service | Missing | compiler 能力分散存在 | diagnostics/symbols/definition/references 聚合 |
| Symbol table | Partial | linker/validator 隐式持有 symbol knowledge | editor-facing symbol index |
| Go to Definition | Missing | 无产品 API | Script -> Procedure/Page Knowledge/Resource |
| Find References | Missing | 只有资产级 dependency scan | source symbol references |
| Structural editing | Missing | 只有 statement source patch | Tree-sitter node based patch |
| Resource documents | Missing | 当前还是 Library/Teach/Annotate surfaces | Procedure/Recovery/Page Knowledge documents |
| Formal Run Instance | Partial | runner/debug/transaction 基础完整 | 一等 `AutomationRun` service |
| Run current Program node | Partial | debug runtime 已提供 location | ProductRun projection |
| Run true progress | Partial | loop frame 已有 iteration/items | Run event/UI contract |
| Run history | Partial | task checkpoint/session history 存在 | Automation revision-bound Run history |
| Automation revision history | Partial | revision hash/CAS 已有 | durable revision history/index |
| Transaction debugger UI | Missing | backend debug information 已充分 | Developer Mode UI |
| Developer raw trace | Partial | report/trace 已有 | Workbench Developer document |
| Connection / reconnect | Partial | Product shell 已有状态 | 新 Workbench shell 继承并统一恢复 document state |

## 4. 可直接复用的 runtime 主干

Workbench 不应重写以下基础设施：

```text
DSL Source
  -> parse
  -> AST + SourceMap
  -> link
     -> Page Knowledge
     -> Procedure
     -> Resolve
  -> normalize
  -> validate
  -> Program execution
  -> Step execution ABI
  -> effect journal
  -> transaction / savepoint
  -> commit / rollback / rewind
```

执行期间已经能获得：

- Program/statement path；
- source range；
- call stack；
- loop item/items/iteration；
- scope；
- value provenance；
- effect + effect semantics；
- World before/after；
- transaction/savepoint；
- failure/recovery context。

这些数据足以支撑 Run document 和 Transaction debugger，缺的是稳定的产品 projection，而不是新的执行器。

## 5. 六个 Workbench 主干缺口

### 5.1 Workbench Document Model

需要新增统一 document abstraction：

```text
WorkbenchDocument
  |- ScriptDocument
  |- ChatDocument
  |- RunDocument
  |- ProcedureDocument
  |- RecoveryDocument
  |- PageKnowledgeDocument
  `- DeveloperDocument
```

至少包含：`openDocuments`、`activeDocument`、`pin`、`close`、`dirty`、`attention`。

### 5.2 Program Document Service

现有 `dsl.get/save/validate/run` 和 revision/CAS 可以作为底座，但需要一层 editor-facing protocol：

```text
openProgram
createProgram
readProgram
updateDraft
validateProgram
saveProgram
closeProgram
```

推荐状态模型：

```text
persisted Source @ revision A
        -> open
Editor Buffer
        -> edit
dirty Source
        -> validate
diagnostics
        -> save(expected=A)
persisted Source @ revision B
```

### 5.3 Semantic Execution Projection

普通 Workbench 不消费 raw tool stream。需要 runtime-side 产品 projection：

```text
AssistantMessage
BrowserAction {
  presentationActionId
  verb
  entity
  valuePresentation
  effectSemantics
  state
  sourceLocation?
}
```

`snapshot/query/resolve` 等 observation 默认 silent；多个机械动作与 retry 应聚合为一个业务动作。

### 5.4 Entity Bridge

现有 Entity Rules 已能完成 DSL symbol -> semantic entity -> runtime target。Workbench 还需要：

```text
Source token
    -> Symbol
    -> EntityRef
    <-> Current Page Entity
```

统一 API：

```text
resolveEntityReference()
highlightEntity()
revealEntity()
clearHighlight()
```

其中 hover 只 highlight；click 可 reveal/scroll/tab-switch，但绝不能执行业务动作。

### 5.5 Formal Run Service

需要把现有 runner/debug/transaction 能力收敛成一等产品对象：

```text
AutomationRun {
  runId
  automation
  revision
  input
  status
  currentLocation
  frames
  currentEntity
  currentAction
  output
  interaction
  recovery
  startedAt
  endedAt
}
```

Run 事件需要表达真实 runtime state，而不是伪进度：`run_started`、`statement_started`、`iteration_changed`、`browser_action_started/finished`、`interaction_requested`、`recovery_started`、`run_completed/failed`。

### 5.6 Script Editor

第一阶段不要求 Tree-sitter 完成后才能交付。可以先用 editor + 现有 compiler：

```text
CodeMirror / Monaco
      +
compileDslSource()
      +
sourceMap
      +
revision/CAS save
```

第一版至少支持：编辑、syntax highlighting、validate、inline diagnostics、Agent patch/diff、save、Test Run。

## 6. Tree-sitter / Language Service 阶段

Tree-sitter 不是第一版 Workbench blocker。初期允许两个 parser 各司其职：

```text
             compiler parser
Source --------------------------> executable AST
   |
   `---- Tree-sitter ------------> editor CST / symbols
```

后续 Language Service 补齐：

- incremental parse；
- syntax nodes/token ranges；
- folding；
- symbol index；
- go to definition；
- find references；
- rename；
- semantic selection；
- structural patch。

compiler parser 在此阶段仍是执行语义权威。

## 7. Chat durability 边界

现有 Session storage 持久化的是：

- metadata；
- report；
- continuation image。

它并不等于 Workbench Chat document。推荐保持现有 Session 为一次 Agent turn 的执行生命周期，在其上新增 Chat document：

```text
Chat Document
  |- Turn -> Agent Session
  |- Turn -> Agent Session
  `- Turn -> Agent Session
```

这样可以保留已经成熟的 Session/HITL/continuation 生命周期，同时得到连续多轮 Chat transcript。

## 8. Run closure 与 revision

当前 `rpa.dsl-runtime-closure` 已能在执行开始时冻结 reachable：

- Procedures；
- Procedure DSL bodies；
- step resolves；
- Page Knowledge profiles；
- resolve bundles。

因此运行中的 Automation 不会被中途保存的新资源内容污染；修改只影响下一次 run。

Workbench 还需要给 Formal Run 增加显式 provenance，例如：

```text
Run #42
Automation: invoice
Automation revision: ...
Dependencies:
  Login procedure @ ...
  Invoice page knowledge @ ...
```

## 9. 已确认的 runtime 缺口

普通 `runSteps` 已支持 Workflow Recovery 自动选择；Program-first retained Agent 使用独立的 transaction/debug recovery，目前尚未消费同一套 Workflow Recovery selector。

这个差异需要收敛，否则会出现：

- Formal runner 能使用 Teach 出来的 Recovery；
- Agent Build/Test execution 却无法自动消费相同 Recovery。

这是 Workbench runtime integration 的明确缺口。

## 10. 实施顺序

建议按以下顺序推进：

1. **Workbench shell + document tabs**；
2. **Script document + real editable DSL Source**；
3. **Chat document + shared Composer**；
4. **Semantic BrowserAction + Entity bridge + 四角高亮**；
5. **Formal Run service + Run document**；
6. **Tree-sitter / Language Service**；
7. **Transaction debugger / structural editing**。

完成前五项后，产品应已经稳定呈现为 **Browser Automation Workbench**；第六、七项继续把它推进成更完整的 Automation IDE。

## 11. Source pointers

- DSL compiler/runtime：`agent/src/program/dsl`、`agent/src/automation/dsl`；
- Program-first Agent：`agent/src/agent/execution/program`；
- debug/transaction/continuation：`agent/src/agent/debug`、`agent/src/agent/continuation`；
- Program persistence/library：`agent/src/agent/workspace/program_*`、`agent/src/agent/library`；
- Workflow/CAS：`agent/src/automation/workflow`；
- Entity Rules：`agent/src/automation/snapshot/rules`、`agent/src/automation/dsl/link/entity_rules.ts`；
- runner/checkpoint/recovery：`agent/src/automation/runner`；
- current product shell：`extension/src/product`；
- current product transport：`agent/src/agent/product`、`extension/src/shared/product_transport.ts`。

