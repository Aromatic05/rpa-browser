# Workbench Extension 前端架构

## 定位

Workbench 前端由独立 package `@rpa/ex-workbench` 持有：

```text
packages/extension/workbench/src/
├── contracts/
├── ui/
├── shell/
├── editor/
├── pages/
└── public/
```

它不是一组独立“页面”，而是一个长期挂载在 Browser World 右侧的 document workbench。`app/extension` 只保留 content/background/start composition 与 `product_ui.ts` / `workbenchPages.ts` 应用级 facade。

## Shell

`packages/extension/workbench/src/shell/mount.ts` 是前端 composition root。

固定结构：

```text
Document Tabs
----------------
Active Document
----------------
Shared Composer
```

不存在 Welcome/Home/Library/Result page router。Library 通过 Quick Open/Resource document 表达，完成 Run 原地 settle。

当前尺寸：

```text
default 520px
min     360px
max     820px
```

Workbench overlay 页面，不修改业务网站自身 layout。

## Mount lifetime

`mountProductUI` 幂等：已存在 root 时返回 passive handle，不挂第二套 controller/UI。

`ProductUIHandle`：

```text
setView
setWorkbenchSnapshot
setDeveloperEnabled
setLocale
open
close
unmount
```

Outer content controller 拥有 refresh cadence；Workbench 自己不为每个 Run 建 polling timer。

## Document model

纯状态机位于 `packages/extension/workbench/src/shell/documents.ts`。

Document：

```text
Script       pinned, 永远存在
Chat         pinned, 永远存在
Run          on-demand, closable/pinnable
Resource     on-demand, closable/pinnable
```

### Run sources

前端可展示：

```text
live      legacy active Task
history   legacy read-only history
service   true AutomationRun service
```

新正式 Run 应使用 service-backed document。

### Resource kinds

前端 Resource tab 可表示：

```text
procedure
recovery
page_knowledge
demonstration
automation
```

其中 backend editable resource service 只直接编辑前三种；Demonstration/Automation 是 reference document。

## Tab state

`WorkbenchDocumentsState`：

```text
documents[]
activeId
mru[]
```

支持：

- activate；
- close；
- MRU fallback；
- reorder；
- pin；
- Resource rename identity migration；
- remove vanished docs。

### Tab persistence

持久化的是**presentation preference**：

```text
order
pinned ids
activeChatId
```

它不能 resurrect 已关闭的 Run/Resource。只有后端再次提供该真实 document 时才应用 remembered preference。

## Persistent renderer

Workbench 的关键设计不是“每次 view 更新重新 render 整棵 DOM”。Source editor、Chat root、Run root、Resource editor 等保持稳定 node identity，`setView/setWorkbenchSnapshot` 只更新状态。

这样必须保持：

- editor cursor/selection/undo/scroll；
- composer draft/focus；
- Chat disclosure；
- Chat scroll anchor；
- Run expanded state；
- tab focus/overlay return focus。

Streaming update 不能 remount editor/composer。

## Composer

Composer mode：

```text
Agent
Build
Run
```

是“同一输入区的交互语义”，不是三个页面。

### Agent

向当前 Chat append user turn。

### Build

把 instruction + 当前 Script source 交给 Build proposal service。结果先进入 proposal/review，不能直接覆盖 editor。

### Run

以当前 Script buffer + inputs/context 调用 `runStartSource`；unsaved/unnamed buffer 也可以运行，不要求先 Save。

## Chat turn FSM

`packages/extension/workbench/src/shell/chatMachine.ts`：

```text
idle
pending_model
thinking
tool_running
responding
waiting_user
pausing
paused
resuming
stopping
```

状态只由**最新用户 turn 后的 blocks + authoritative activeTurn** 推导；历史 streaming block 不得驱动当前 Composer。

主动作：

```text
send
stop
continue
```

`waiting_user` 有 pending HITL 时不把 Continue 当默认动作。

## SourceEditor

`packages/extension/workbench/src/shell/sourceEditor.ts` 使用 CodeMirror 6，长期实例化。

能力：

- undo/redo/history；
- multi-cursor；
- find/replace；
- line numbers；
- diagnostics；
- fold；
- completion；
- definition/references；
- semantic selection；
- breadcrumbs；
- breakpoint/conditional breakpoint；
- Problems/Outline；
- context menu；
- source range reveal。

### Language service

`packages/extension/workbench/src/editor/` 使用 `web-tree-sitter` 维护 editor CST/semantic snapshot。

`LanguageSnapshot` 提供：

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

Compiler runtime 仍由 `@rpa/script`/`@rpa/executor` 权威验证；Tree-sitter 负责增量编辑能力，两者不能因方便而合并成一个错误 parser。

## Breakpoints

Source editor breakpoint 是 typed line + optional condition。Frontend 保存 enabled/disabled/condition presentation；发给 Run 前转换成 backend DSL breakpoint contract。

后端再次 compiler validate condition。UI validation 不是安全边界。

## Chat document renderer

`documents/chat.ts` 只渲染 typed semantic blocks：

- User/Assistant；
- Thinking；
- Tool Call/Output；
- BrowserAction；
- Interaction；
- Program change；
- Notice。

Raw args/result、selector、duration 不进入普通 transcript。

### Scroll follow

Chat 保留每个 chat 的：

```text
scrollTop
follow bottom?
newActivity?
fingerprint
```

用户向上阅读时 streaming 不强制跳到底部，而显示 New activity。

## Run document renderer

`documents/run.ts` 有 legacy 与 service-backed 两种 adapter，但 document 语义一致：结构化 Run 状态，不是 Chat。

Service Run 可显示：

- lifecycle；
- source location；
- Program tree/overview；
- current/skipped node；
- loops/progress（仅 backend 有 denominator 时）；
- semantic Entity；
- HITL；
- output/failure；
- debugger controls。

不存在 fake percent/tool count。

关闭 Run tab 只关闭 view，不 stop backend Run。

## Resource renderer

`documents/resource.ts`：

- Procedure/Recovery：persistent DSL SourceEditor；
- Page Knowledge：typed inspector + Annotate；
- Demonstration：reference + Replay；
- Automation：reference + Run。

Dirty Procedure/Recovery close 必须走 Save / Don't Save / Cancel，Close Others 也不能绕过。

## Palette / Settings / overlay

Quick Open、Command Palette、Settings、Authoring 使用 viewport-level overlay，不缩小 editor document。

Overlay 关闭后恢复：

- active document；
- focus；
- cursor/selection；
- scroll；
- Composer draft。

Escape 只关闭最高层 transient surface / authoring capture；没有 transient owner 时不自动 collapse Workbench。Collapse 由明确 button/command 触发，避免宿主网页或内部 editor 的 Escape 被 shell 抢占。

ordinary `<all_urls>` content Workbench 挂载在 **closed ShadowRoot** 中，但 closed root 只负责 page-side projection 隔离，不被当作 secret authority 的唯一依据：普通网页侧 Settings 不创建 credential input，也不持有 credential value；Model credential 的读取/保存跳转 `chrome-extension://` trusted Settings。Approval 与 Recovery 的最终高风险语义/确认控件同样只在 extension-owned trusted confirmation surface 渲染，ordinary content 只显示 generic confirmation intent。privileged Product/Workbench mutation 还必须经过真实 Chromium user-activation authority；synthetic DOM event 不能继承先前真实点击的 authority。

## Keybindings

Keybinding registry + persistent override：

- portable `Mod`；
- conflict detection；
- invalid config fail closed；
- editor/debugger 使用 effective registry，不硬编码第二套 F-key；
- Chromium 保留的 `Mod+Tab`、`Mod+W`、`Mod+1`、`Mod+2` 不作为 content Workbench 默认绑定，也不能通过 Settings 录制成一个浏览器会先截获的假 shortcut；`Mod+P` / Command Palette 等已通过真实 Chromium gate 的 binding 才拥有默认值。

## Snapshot-ignore

Workbench host/panel/launcher 带 `data-rpa-snapshot-ignore`。Snapshot capture 应忽略产品自身 chrome；原子 pointer action 会临时对该 chrome 设置 hit-test pass-through，避免覆盖层挡住真实网页目标。

## 关键不变量

1. document node/editor lifetime 独立于 polling/streaming render。
2. Script/Chat 核心 document 永远存在。
3. tab preference 不创建 runtime object。
4. Run close != Stop。
5. unsaved Script 可直接 Run，但不隐式 Save。
6. Tree-sitter editor parse 与 runtime compiler 分工明确。
7. ordinary UI 只消费 sanitized typed contracts。
8. overlay/streaming 不抢用户 focus/scroll。

## 测试入口

```text
packages/extension/workbench/src/shell/__tests__/
packages/extension/workbench/src/editor/__tests__/
packages/extension/workbench/src/pages/__tests__/
app/agent/tests/e2e/product_gui/
```
