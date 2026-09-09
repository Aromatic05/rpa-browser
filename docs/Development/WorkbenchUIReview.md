# Workbench UI 安全与状态整改执行规格

本文既是审查记录，也是后续 coding agent 的**直接实施规格**。审查对象为 `packages/extension/workbench`（右侧常驻 Workbench 面板，类 VS Code shell），并向外追到 `app/extension` 的 Workbench mount/adapter、content-script trust boundary 与 `packages/agent/workbench` 的 Run/Chat typed contract。范围为人机交互、UI 状态正确性、凭据/UI 安全边界、长期运行性能、可维护性与规格一致性。

初始结论来自源码静态审查与既有 JSDOM tests；Phase 0-3 的 correctness/security/concurrency/scaling gate 已按各阶段前置关系完成，Phase 3 的真实 focus/IME/shortcut/drag/context-menu/narrow-viewport Chromium 验收仍按计划留在 Phase 5 统一收尾。**后续 agent 不应重新从“这些问题是否成立”开始泛审，而应按本文优先级实施、补测试并用真实浏览器收尾。**若实施过程中发现证据推翻某条结论，应先把反证与替代不变量写回本文，再调整实现；不得默默绕开。

涉及的核心文件：

- `shell/mount.ts`（composition root，3352 行）
- `shell/tabs.ts`、`shell/palette.ts`、`shell/composer.ts`、`shell/keybindings.ts`、`shell/sourceEditor.ts`
- `ui/common.ts`、`ui/contextMenu.ts`、`ui/styles.ts`
- `shell/documents.ts`、`pages/chat.ts`、`pages/resource.ts`、`editor/script.ts`
- `app/extension/src/content/product_mount.ts`、`workbench_program_documents.ts`
- `packages/agent/workbench/src/run/*`

### 实施边界

- **先安全/正确性，后整理。** S1-S3 与严重级 identity/lost-update 必须先于 `mount.ts` 拆分、样式整理、ARIA/touch polish。
- **Extension 侧整理不升级成新 package。** 只在已有 `packages/extension/workbench` 内按真实 owner 收敛 controller/state；不能因为一个目录或单层职责就再拆包。
- **不扩大产品功能。** 不顺手新增 dashboard、Run 参数 DSL、历史系统、全局 toast、第二套 Settings 或新的 backend abstraction。只补本文所需 contract。
- **不以“禁用所有编辑”掩盖 race。** Save/Validate/Reload/rename 等必须使用 generation/identity 保证正确写回；只有操作语义本身要求独占时才禁用编辑。
- **不以 closed ShadowRoot 单独宣告安全完成。** S1/S2/S3 分别要求 secret boundary、command authority、trusted HITL rendering；三者缺一不可。
- **不把 legacy Task history 当 Formal Run history。** Workbench AutomationRun 的 reload/history 必须走自己的 typed contract。
- **不为测试改变产品语义。** 测试使用 deferred Promise、hostile fixture page、fake store 等重现真实契约；不能为了让 test 绿而添加只存在于测试环境的行为。

## 一、人机交互 / UI 正确性问题

### 阻断（安全边界）

**S1. API Key 在 `<all_urls>` content Workbench 的 open Shadow DOM 中输入，宿主页面脚本可读取真实凭据**

这不是 Shadow DOM 样式隔离是否完善的问题，而是 secret 被放进了错误的 trust boundary：

- Extension manifest 的 content script 与 host permission 都是 `<all_urls>`，并在 `document_start` 注入（`app/extension/manifest.json` 第 14-39 行）；
- Workbench host 直接挂到业务页面的 `document.documentElement`，并使用 `attachShadow({mode: 'open'})`（`mount.ts:382-396`）；
- Settings 在这个 shadow root 内创建真实 `input[type=password]`，其 value 同步到 `state.modelSettings.apiKey`（`mount.ts:273,334,1101-1105`），Apply 时再通过 content-side `configureModel` transport 发出（`mount.ts:888-894`、`product_mount.ts:466-483`）。

Chrome content script 的 isolated world 隔离的是 JavaScript execution context，不隔离 content script 与宿主页面对同一 DOM 的访问。这里又明确使用 **open** ShadowRoot，所以任意宿主页面脚本都可以从 `#rpa-product-panel.shadowRoot` 找到 API Key password input 并读取 `.value`。`type=password` 只遮视觉显示，不提供 confidentiality；现有 redaction 也只保护保存后 projection/log/response，不可能补救用户正在网页 DOM 中输入的明文。

这与 `SecurityAndCredentials.md` 的“普通 Product/Workbench 禁止 API key，Settings 可输入但保存后不回显”组合后暴露出一个遗漏：文档没有区分 **extension-owned Settings surface** 与 **untrusted page content surface**，于是“允许 Settings 输入 secret”被错误实现到了业务页面 DOM 里。

修复方向不应是简单把 `open` 改成 `closed`：closed ShadowRoot 只是降低普通页面代码的直接遍历能力，并没有把 secret entry 移出不受信任网页的 DOM/lifecycle 边界。普通网页 Workbench 应只显示 `credential configured / missing` 与 `Open Model Settings`，**不得创建、保存或 transport API Key value**。真正的 credential entry 应只发生在 extension-owned origin（例如 `chrome-extension://...` New Tab / Settings page，或等价的独立扩展页面）。

仓库已经有一条可复用的安全迁移 seam：`MSG.OPEN_MODEL_SETTINGS` 会由 background 打开 `chrome.runtime.getURL('newtab.html?rpaModelSettings=1')`（`background/cmd_router.ts:167-170`）。但当前源码没有消费 `rpaModelSettings` query flag，因此这条路径还没有形成“打开即进入 Model Settings”的完整产品闭环。应完成这条 extension-origin route，再删除 ordinary content Workbench 中的 API Key field/`configureModel(apiKey)` 能力。Model ID/Base URL/Thinking 等非 secret 设置是否继续允许 inline 编辑可以另行决定，但 secret value 必须与它们拆开 trust boundary。

**S2. Hostile page 可以伪造 Workbench “用户操作”：open ShadowRoot + 无 event provenance 让网页脚本直接驱动 Agent/HITL command**

S1 暴露的不只是 credential confidentiality。由于 ShadowRoot 可被宿主页面遍历，页面脚本也能取得 Workbench 内的 button/input，并调用 `.click()`、写 `.value`、dispatch `input/change` 等 synthetic DOM event。当前 UI command plumbing 没有任何 trusted-user provenance：

- shared `button()` helper 的签名是 `onClick: () => unknown`，click listener 直接 `void onClick()`，连原始 MouseEvent 都丢掉（`ui/common.ts:104-125`）；
- Composer `textarea` 的 `input` handler 无条件把 DOM value 写入 `ctx.ui.composer`，Send button 又无 event 校验调用 `ctx.sendInstruction(...)`（`composer.ts:211-235`）。因此页面脚本可以写 prompt -> dispatch input -> `.click()` Send，把页面 JavaScript 变成 Workbench/Agent command injector；
- Approval card 的按钮直接 `ctx.commands.approve()`（`pages/interactions.ts:25-40`）；ProductController 的 `approve()` 只通过 `activeInteraction()` 取得当前 `{taskId, interactionToken}` 后调用 backend `client.approve(taskId, token)`（`product_controller.ts:905-920,1083-1085`），没有 `event.isTrusted`、browser user activation 或 extension-owned confirmation。interaction token 只能证明“这是当前 interaction”，不能证明“这个决定来自用户”。Recovery / guidance / Run / authoring 等其他可达 mutation 也使用同一类无 provenance command port。

因此 hostile page 不仅能窃取设置中的 secret，还能在 approval card 出现时程序化批准 effect，或者在空闲时注入 Agent prompt / 触发 Automation、Stop、Recovery 等 Workbench 动作。两步 Stop 之类 UI 确认也不是 security boundary：页面脚本可以连续点击两次，只要 handler 不验证真实 user activation。

修复必须把 **UI event 与 authority** 分开设计。最低要求是：所有有 side effect / control-plane 意义的 content-surface command 在最靠近 UI authority boundary 的统一入口验证 trusted browser event provenance，synthetic DOM event 一律不得进入 privileged command port；不能在每个 button 临时补 `isTrusted`。更高风险的 HITL approval / recovery commit 应考虑在 extension-owned surface 完成最终确认，使 hostile page 连确认 DOM 都不可控。普通 document navigation、展开 details 等无副作用本地行为可以继续接受普通 DOM interaction。

把 ShadowRoot 改成 closed 可以作为减少 page traversal/tampering surface 的 defense-in-depth，但不能取代 command authority contract；反过来也不能只加 `event.isTrusted` 而继续让 API Key 留在页面 DOM。S1 与 S2 必须分别修复 confidentiality 与 authority。

**S3. 整个 Workbench projection 都处于 page-readable/page-mutable DOM，既泄露 workspace 数据，也破坏 HITL 展示完整性**

S1 的 API Key 只是最敏感的一个字段。当前 open ShadowRoot 里还直接渲染了大量本不属于宿主网站的数据：

- Chat user/assistant/thinking/tool summary 直接把 backend block 文本放进 DOM（`pages/chat.ts:105-151,350-418`）；
- Script editor 把 Automation `source` 放进 `script-source` editor（`editor/script.ts:198-250`）；
- Procedure/Recovery Resource 使用同一 source editor，Run document 还渲染 terminal output/failure 与 Program 信息（`pages/resource.ts`、`pages/run.ts:594-603`）。

这些 projection 可以来自当前 workspace 的历史 Chat、Automation、Resource、Run，而不一定由当前网站产生。宿主页面脚本可以遍历 open ShadowRoot 后读取并 exfiltrate 这些内容。因此即使完全移除 API Key，普通网页仍然能读取用户的 Workbench transcript/source/run result，confidentiality boundary 依旧没有闭合。

更严重的是 **UI integrity**：Approval card 的 `effectName / risk / evidence / details` 先被渲染成普通 DOM 文本，而点击 handler 闭包仍绑定原始 `interaction`（`pages/interactions.ts:25-40`）。宿主页面可以在不改变 handler 的情况下把可见 risk/effect 文案改成另一段“安全”描述，再等待用户亲手点击 Approve。此时 `event.isTrusted === true` 也不能证明“用户批准了 backend 实际要执行的那件事”，因为用户看到的授权语义已经被 hostile page 篡改。

因此 S2 中的 trusted-event gate 只能阻止 synthetic command injection，**不能单独构成 HITL authorization boundary**。高风险 Approval/Recovery 需要 trusted rendering + trusted input 两者同时成立。推荐把最终确认放到 extension-owned origin（extension page/side panel，或 page 内嵌但受 same-origin policy 隔离的 extension-origin iframe）；宿主页面可以决定 iframe element 是否存在/被遮挡，但不能读取或改写其内部授权语义。若 ordinary docked Workbench 继续保留 page-side renderer，至少应把它降级为低权限 context/navigation surface，并使用 closed ShadowRoot 减少 transcript/source 的直接 page traversal；不能继续把 open Shadow DOM 当作“仅仅是 CSS 隔离”。

### 严重（功能正确性级）

**1. Escape 的 ownership 错误：document capture 先于组件处理，兜底还会折叠整个 Workbench**

`shell/mount.ts:3205` 以捕获阶段在 `document` 上监听 keydown，Escape 责任链的兜底分支是 `collapsePanel()`（`mount.ts:3203`）。捕获阶段先于目标元素处理器执行，因此内部组件即使正确实现了 Escape，也来不及阻止 shell：

- Chat 消息编辑器的 Escape 在 `pages/chat.ts:92` 处理，会先被 shell 截获；
- `sourceEditor.ts` 的 Find / Replace / Rename / breakpoint condition 输入同样只在组件/目标阶段处理，并没有更早的 document-capture ownership；
- 焦点在宿主页面按 Escape（例如关闭网页自身弹窗），只要 Workbench 展开且没有 shell 已知 overlay，Workbench 也会折叠；
- `ui/contextMenu.ts:54` 在菜单打开时才动态注册自己的 document-capture Escape listener，而 Workbench 的 listener 更早注册在同一个 `document` 上。于是从 tab/editor 打开的 context menu 按 Escape 时，Workbench listener 先执行兜底 collapse，随后 context menu 才关闭。也就是说菜单并未进入统一的 transient-surface stack。

修复方向：Escape 必须由明确的 transient-surface ownership stack 处理；普通 Escape 不承担 collapse Workbench。全局 handler 至少先限制 `event.target` / composed path 的 ownership，并尊重已被更内层 surface 消费的语义。context menu 也必须进入同一套 overlay/focus 生命周期，而不是自己再挂一条 document listener。

**2. 多条默认快捷键在 Chrome content-script 模型下不可达**

`shell/keybindings.ts:30-45` 的默认绑定中，`Mod+W`、`Mod+Tab`、`Mod+1`/`Mod+2` 与浏览器自身标签页/窗口快捷键冲突，content script 不能把它们当作可靠产品入口；设置界面仍将它们展示为正常可用绑定（`mount.ts:1147`）。`F12` 还与 DevTools 冲突，需要真实 Chromium 验证。

这不只是实现问题：`ProductDeliverySpec.md:650-654` 也把 `Ctrl/Cmd+Tab`、`Ctrl/Cmd+W` 写成产品默认键，因此规格与实际宿主能力一起需要修正。默认值应换成浏览器页面内稳定可达的组合，设置 UI 还应拒绝或警告已知浏览器保留键。

**3. 后台刷新会重建全局 overlay DOM，直接破坏正在进行的输入**

`renderAll()`（`mount.ts:1740`）总会调用 `renderGlobalOverlay()`，后者以 `globalOverlayHost.innerHTML = ''` 全量重建（`mount.ts:1295`）。Agent 运行期间 snapshot / 流式状态更新会持续触发 `renderAll()`：

- Settings 正在输入 Model ID / Base URL / API Key 时，input node 被替换，焦点与 IME composition 都可能中断；
- Quick Open 的 `selectedIndex` 是 renderer 局部变量，每次重建从 0 开始（`palette.ts:230,286`），后台刷新会把键盘选择拉回第一项；
- filter 虽会重新 focus，但 cursor/selection 不能作为可靠状态保留下来。

Composer 已采用持久 node + `update()`（`mount.ts:1672-1680`），Chat 也已经有保留 message editor / rename header 的增量 patch；overlay 与 tab bar 却还停留在另一套渲染模型。应统一到持久 view / keyed patch，而不是继续增加“重建后恢复”补丁。

**4. Workbench snapshot / Chat refresh 没有 freshness identity，旧响应可以回滚新状态**

当前刷新链不只“渲染次数多”，还缺少异步结果 ownership：

```text
controller.subscribe
  -> ui.setView(view)
  -> renderAll()
  -> refreshWorkbench()
  -> snapshot()
  -> setWorkbenchSnapshot(snapshot)
  -> loadChat(currentChatId)
  -> getChat(chatId)
```

同时 `mountProductUI()` 自己还会在初始化时调用 `loadInitialWorkbench()`；New Tab mount 又会主动 `refreshWorkbench()`。这些路径可以产生并行 `snapshot()`。`WorkbenchSnapshot` 本身没有 sequence/revision，`setWorkbenchSnapshot()`（`mount.ts:3249-3255`）也无 generation 检查，谁最后 resolve 就无条件覆盖 `state.workbenchSnapshot`。

每次 snapshot 又会再次 `loadChat()`。`loadChat(chatId)` 只防“已经切换到另一个 chatId”，不能防同一个 chatId 的两个请求乱序返回。因此旧 snapshot 或旧 Chat document 都可能晚到并把 UI 投影回旧版本。

这个 stale snapshot 还会跨出 UI shell：`applyWorkbenchSnapshot()` 根据 snapshot 中的 active Chat turn / Run 调用 `onWorkbenchActivityChange(active)`（`mount.ts:624-627`），外层把它接到 `controller.noteWorkbenchActivity()`。Controller 的 scheduler 把 `workbenchActive` 纳入 `hasActiveWork()`，默认 active cadence 是 400ms、idle cadence 是 8000ms（`product_controller.ts:139-140,228-232,786-804`）。因此一张较旧的“无 active work” snapshot 不仅能把 UI 投影倒退，还可能把仍在运行的 Workbench 错降到 idle polling，进一步延长 stale 状态。这使 freshness 必须在进入 `applyWorkbenchSnapshot()` **之前**解决，不能只在 Chat renderer 层补 guard。

修复方向：外层 refresh coalesce / single-flight；snapshot 至少带单调 revision，或 UI 用 request generation 丢弃旧响应；Chat 同样按 `(chatId, revision/requestGeneration)` 接受结果。不要让 `setWorkbenchSnapshot()` 无条件再触发一次完整 Chat fetch。

**5. Script async lifecycle 没有 source generation：Save/Reload 会吞新输入，Validate 会把旧诊断贴到新 source**

`editor/script.ts:240-244` 的 Ctrl/Cmd+S 进入 `saveScript()`；`mount.ts:2373-2381` 把当前 `state.script` 发给 `saveProgram()`，但 CodeMirror 没有因为 `scriptBusy === 'saving'` 变为只读，`editScriptSource()`（`mount.ts:2280-2296`）也没有 busy guard。

于是顺序可以是：

```text
Save(source=A) 发出
用户继续输入 -> local source=B
Save(A) resolve
state.script = returnedDocument(A)
```

后端 revision CAS 只能防另一个持久化 revision 覆盖当前文件，不能防 UI 自己在请求发出之后产生的本地 B。这里会真实吞掉用户输入。

同一缺口还存在于另外两条 Script action：

- `validateScript()` 把发起时 source A 交给 `validateProgram()`，但 resolve 后只检查 `state.script` 仍存在，就把 A 的 diagnostics / compileState 合并到**当前** Script（`mount.ts:2346-2365`）。如果用户期间已编辑成 B，B 会显示 A 的诊断结果；
- `reloadScript()` 发出 `openProgram(name)` 后，CodeMirror 同样继续可编辑。用户点击 Reload 后继续输入 B，旧 reload completion 会 `replaceScriptDocument(document)`（`mount.ts:2388-2406`），把请求发出之后的新输入 B 一并覆盖。Reload 可以丢弃“点击 Reload 那一刻”的未保存修改，但没有资格丢弃之后新产生的编辑。

修复不能简单粗暴地依赖“所有请求期间禁用编辑器”。更稳妥的是 ScriptDocumentController 持有 monotonic source generation：Save/Reload completion 只有在仍拥有对应 generation 时才允许整体替换 buffer；Save 在 source 已变化时只更新可安全合并的 persisted revision/savedSource；Validate 的 diagnostics 必须绑定 source hash/generation，旧结果直接丢弃。Build 已经用 `current.source === baseSource` 做了类似上下文校验，可以统一成 document mutation token。

**6. Chat 的多条异步 mutation 没有 chat ownership，切换会话后旧 Chat 结果可写进新 Chat UI**

`acceptWorkbenchChat()`（`mount.ts:760-778`）最终无条件执行 `state.workbenchChat = {status: 'ready', chat}`。`appendToChat()` 与 `amendCurrentChat()` 已经显式检查 `state.chatId === chatId`，说明代码本身已经承认这种 ownership 必要；但以下路径没有同样的 guard：

- `renameChat()`（`mount.ts:2574-2581`）；
- `branchChatTurn()`（`2607-2614`）；
- `selectChatBranch()`（`2616-2624`）；
- `editChatTurn()`（`2626-2635`）；
- `regenerateChatTurn()`（`2637-2645`）；
- Build propose/commit/discard 对 Chat transcript 的写回（`2814-2832`）。

用户在 Chat A 发起操作后切换到 B，A 的 Promise 晚到即可令 `state.chatId === B`、`state.workbenchChat.chat.chatId === A`。这已经不是显示延迟，而是状态 identity 被破坏。应把 Chat document state 以 `Map<chatId, ChatState>` 或至少 request-scoped guard 管理，不能只保留一个全局 `workbenchChat` 槽。

`createChat()` 还有相邻的 intent race：它没有 `creating` / request token。用户点击 New Chat 后在请求完成前主动切回已有 Chat，旧 create Promise resolve 时仍会无条件把 `state.chatId` 改成新建 Chat 并激活 Chat document（`mount.ts:2539-2555`）；快速点击两次 New Chat 时，最终 active Chat 只取决于两个请求的 resolve 顺序。创建本身可以继续完成，但“是否仍应抢占当前选择”必须由发起时的 intent generation 决定。

`archiveChat()` 也会抢回已经改变的选择：归档 A 后它等待 `archiveChat(A)`，再等待新的 snapshot，最后无条件用 `snapshotChatId(snapshot)` 重设 `state.chatId`（`mount.ts:2583-2604`）。如果这两个 await 期间用户已经切到 B，archive completion 仍会覆盖 B。归档 A 的持久化动作可以继续完成，但它只有在 active-chat selection generation 未变化时才有资格自动选择 fallback Chat。

发送前还有一条更直接的 routing race。`resolveChatId()`（`mount.ts:2782-2790`）只在 `await workbenchDocuments.snapshot()` **之前**检查一次 `state.chatId`。如果调用开始时还没有 Chat，等待 snapshot 期间 New Chat / 其他 refresh 已经把当前选择切到 B，旧 snapshot 返回后仍会无条件 `state.chatId = snapshotChatId(snapshot)`，随后 `appendUserMessage()` 就把用户刚输入的消息发到旧 default Chat。这里不是“返回后 UI 串线”，而是请求本身发错目标。

`loadInitialWorkbench()` 也有同一类 startup intent race：initial snapshot resolve 后无条件重设 `state.chatId`（`mount.ts:823-832`），没有证明初始化请求仍拥有 active-chat selection。修复时应把“Chat 选择 generation”统一用于 initial load、resolve-for-send、create、switch 与 mutation completion；`await` 之后必须重新验证 ownership，不能只在进入 async 函数时检查一次。

**7. Automation 打开同样缺少 request identity，A/B 乱序会打开错误 Script**

`openAutomation(name)`（`mount.ts:2141-2168`）发出 `programDocuments.openProgram(name)` 后既不记录 requested name/generation，也不把后续 open 操作挡住；Promise resolve 时无条件 `replaceScriptDocument(document)` 并激活 Script。

因此可以稳定形成：

```text
Open A -> request A pending
重新打开 Quick Open -> Open B -> request B pending
B resolve -> Script = B
A late resolve -> Script = A
```

`revealScriptLocation()` 在需要跨 Automation 打开 source 时也有同类无 generation 的 `openProgram()`（`mount.ts:2104-2117`）。这里应由 Script document controller 持有单调 load generation / requested automation identity；较老 load 只允许被丢弃，不能通过“最后 resolve 者获胜”决定当前文件。

**8. Resource open/rename/close 生命周期也会吞掉较新的本地编辑**

Resource editor 的 Save/Validate 主路径已经做了 `draftSource === source` freshness guard，但 document lifecycle 本身没有同等保护，至少存在三条确定 race：

1. **close while loading -> reopen -> stale load 覆盖**：`openResource()` 把状态设成 `loading` 后启动 Promise（`mount.ts:2170-2201`）。`closeWorkbenchDocument()` 只对 `status === 'ready'` 走 backend close；loading resource 会直接从 tab model 删除，却不会取消旧 Promise、也不会删除对应 `resourceDocuments` entry。用户随后重新打开同一 id 会启动第二次 load；新 load 先完成并开始编辑后，第一次旧 load 仍可晚到并无条件 `set(id, readyDocument)`，覆盖新 draft。
2. **clean close pending 时仍可编辑**：clean Resource 点击 close 后，`closeResourceTab()` 直接等待 backend `closeResource()`（`mount.ts:1979-1996`），期间没有设置 `closing` busy。SourceEditor 仍保持可编辑，`editResourceSource()` 也不检查 busy（`2203-2215`）。如果用户在网络返回前继续输入，close success 仍会删除 resource state/tab，新输入直接丢失。
3. **rename pending 时仍可编辑**：rename 虽把 `busy` 设成 `renaming`（`1930`），但 editor input 本身没有因此只读，`editResourceSource()` 仍接受输入。rename success 随后用 backend 返回的 `result.document` 整体替换当前 latest state（`1949-1954`），可以把 rename 请求发出后的本地编辑覆盖掉。

这说明 Resource 不应由 tab model + `Map` + 若干独立 Promise 共同“碰巧”维护生命周期。需要一个按 resource document identity 持有 `loadGeneration / mutationGeneration / closing` 的 controller；close/rename 成功写回前也必须核对发起时 document revision 与当前 local generation。

**9. Formal AutomationRun 的 reload/History 前端投影没有接上真实 Workbench Run durability**

**Phase 2 状态：已修复。** 以下保留审查时证据。审查时 backend `WorkbenchSnapshot.runs` 直接承载 `runService.list()` 的完整列表，extension adapter 也完整映射成 `snapshot.runs`；前端 `applyWorkbenchSnapshot()`（审查时 `mount.ts:616-623`）又只对 `state.serviceRuns` **已经存在**的 run 调 `updateServiceRun()`。因此刚 mount/reload 时 `state.serviceRuns` 为空，backend 即使返回仍存在的 active Run，UI 也不会 `bindServiceRun()`、不会重建对应 Run document。

这直接违反 `AgentProductInteraction.md:893-899` 的 reconnect contract：Extension/panel reload 后必须 reattach backend 仍存在的 active Run/Agent continuation，并恢复 last-known Run projection。

History 当时还有第二层错接：Quick Open `runItems()` 读取 `WorkspaceProductView.history: TaskHistoryEntry[]`，点击后 `openRecentRun()` 又走 `commands.openHistoryTask(taskId)`；审查时 Recent Run surface 实际 reopen 的仍是 legacy Task detail，而不是 `WorkbenchAutomationRun`。这与 `AgentProductInteraction.md` / `WorkbenchInfrastructure.md` 已明确的“Formal Workbench Run 独立持久化，不能用 legacy Task history 替代”相冲突。

修复方向：snapshot hydration 必须区分 active/non-terminal Run 与 historical Run metadata。Active Run 在 reload 时重新 bind 成 service Run document；Recent Run 数据源直接来自 Workbench Run index/history，并用 `getRun(runId)` 打开 read-only service Run document。Legacy Task history 只服务 Agent Task，不再冒充 AutomationRun history。

**10. Workspace rebinding contract 实际是 no-op，Workbench 没有 workspace identity reset**

真实 content lifecycle 明确支持同一页面重新绑定 workspace：`SET_TOKEN` 收到新的 `workspaceName` 后更新 `currentBinding`，并在 binding 变化时调用现有 UI handle 的 `setPageWorkspace(workspaceName)`，不是先 unmount/remount Workbench（`entry/content.ts:333-351,561-563`）。`ProductMountHandle` 也把它公开成 `setWorkspace(workspaceName)`。

但 `mountProductFromContent()` 的实现完全忽略新参数：`setWorkspace: () => { void controller.refresh(); }`（`product_mount.ts:517-522`）。因此至少有三层 owner 仍停在 mount-time workspace：

- `ProductController` 的 `options.workspace` 是构造时固定值，`state.view.workspace` 与 library sanitize 都继续写旧 workspace（`product_controller.ts:188,392`）；
- tab preference store 在 mount 时以旧 `options.workspaceName` 创建（`product_mount.ts:474`），没有换 store；
- shell 的 Script、Resource map、Chat drafts/input history/attachments、open documents 与 serviceRuns 没有 workspace namespace；`applyWorkbenchSnapshot()` 甚至不检查 `snapshot.workspace` 是否和当前 workspace 一致。

因此一旦底层 product binding 已切到新 workspace、而同一 mounted Workbench 开始收到新 workspace 的 snapshot/document response，旧 workspace 的 transient/document state 不会被清空，presentation preference 仍会写到旧 workspace key。最坏结果是旧 Script/Resource/Chat draft 与新 workspace backend truth 同时存在于一个 shell 中；至少 workspace label 与 preference ownership 已确定错误。

这是 identity boundary，不应靠逐字段“同步掉旧值”修。`setWorkspace(next)` 要么显式销毁并重建 workspace-scoped controllers/stores/document state，要么根本删除这个热切换 API，规定 binding 改变必须 remount。`setWorkbenchSnapshot()` 也应拒绝与当前 workspace identity 不匹配的 snapshot，避免旧/新 workspace 异步响应交叉写入。

**11. 规范要求持久化的 Workbench presentation/draft state 只实现了一半，remount 会丢未发送 Composer 输入**

`AgentProductUI.md:330-334` 明确规定：collapse/reopen 要保留现场，且 `width、active tab、tab order、pinned docs、composer mode、draft` 都应持久化。当前真正落到 Chrome store 的 `WorkbenchTabPreferences` 只有 `order / pinned / activeChatId`（`documents.ts:57-64`）；这里的 `activeChatId` 是 Chat document 内部的会话选择，不是 Workbench `activeId`。

当前缺失项是确定的：

- **width**：只存在 `state.width`；real mount 不传 restored `initialWidth`，外层 `commands.resize` 又是 no-op；
- **active document**：`state.documents.activeId` 只在内存，tab preference schema 没有 active document id；
- **composer mode**：`state.composerMode` 初始永远是 `agent`，切换只改内存；
- **Composer draft / attachment draft**：`composerDrafts` 与 `composerAttachmentDrafts` 都只是 mount-local `Map`，仓库内没有第二条 persistence path；unmount/remount 后直接清空。

最后一项已经不是“恢复手感”问题：用户在 Chat/Build Composer 中尚未发送的文字或附件，在 content/extension remount、workspace lifecycle rebuild 等情况下会丢失，而规范明确要求 draft retention。建议建立 workspace-scoped `WorkbenchPresentationStore`，至少统一拥有 width、active document、composer mode 与 per-chat/per-mode draft metadata；附件若包含大二进制，不应把 base64 直接塞进 `chrome.storage`，而应持久化安全的 attachment reference / staged blob identity。Tab order/pin/activeChatId 可以并入同一 store，避免 presentation state 被拆成多套并发写协议。

### 中等（交互/状态管理不合理）

**12. Settings dirty 不仅会静默丢失，保存过程中还能产生“未保存但被标成已保存”的 lost-update**

关闭 Settings 的 X（`mount.ts:1028-1032`）、backdrop（`1299-1305`）与 Escape（`3182-3186`）都不检查 `state.modelSettings.dirty`。这已经违反 `AgentProductUI.md` 对 Settings 未提交编辑不得 backdrop-dismiss 的约束。

更严重的是保存期间 input 仍可输入：`saveModelSettings()` 先构造一次 save payload，然后等待 Promise；这期间输入 handler 继续修改同一个 `state.modelSettings` 对象并设置 `dirty = true`。保存 resolve 后代码又基于旧操作的 `settings` 引用构造新 state，最后强制 `dirty: false`、`apiKey: ''`（`mount.ts:894-908`）。因此用户在点击 Apply 后继续输入的内容可以没有进入该次请求，却被 UI 标记成已保存。

修复方向与 Script 相同：保存请求带 generation/input snapshot；resolve 时只确认自己实际提交的版本。如果当前输入已变化，保留 dirty。关闭策略要么 save-on-change，要么明确 Save/Discard/Cancel，不能让 dirty 只是一个从未参与生命周期决策的字段。

**13. Run 模式下输入的文字被静默丢弃**

Composer Run 模式 placeholder 为 "Run inputs or context…"（`composer.ts:90`），暗示输入会作为运行参数，但发送时直接调用 `runScriptBuffer()`（`mount.ts:1645-1646`），文本未被消费。要么定义 Run input contract 并消费它，要么 Run 模式禁止文本输入并改文案。

**14. 全局快捷键不区分焦点上下文，也不处理 composition**

`onKeyDown` 命中 keybinding 时不先判断 editable target / composed path；设置搜索、Chat rename、网页输入框内的 F5/F9/F2 都可能触发 Workbench 命令。`keybindings.ts:67` 还允许无 modifier 的单字母 binding，一旦用户绑定裸字母，普通打字即可触发命令。全局 handler 也没有统一的 `event.isComposing` / input ownership gate。

`ProductDeliverySpec.md:665` 已明确规定 global shortcut 不得吞掉正常 editor/composer 输入，因此这里是实现违反既有 contract。

**15. Tab 条每次渲染全量重建并回吸滚动**

`renderTabs()` 先 `tabHost.innerHTML = ''`（`mount.ts:917-919`），`renderTabBar()` 又对 active tab 无条件 `scrollIntoView()`（`tabs.ts:205-208`）。流式期间用户横向滚动浏览其他 tab 会反复被拉回 active tab，tab 按钮本身的 focus 也会丢失。

Tab reorder 还会被同一渲染策略直接打断。`renderTabBar()` 每次创建一个局部 `const drag = {sourceId: null}`（`tabs.ts:181-188`）；dragstart 只把 source id 写进这个对象。若拖动期间任何 snapshot 导致 `renderAll()`，旧 tab DOM 与旧 `drag` 一起被销毁，新 renderer 的 `sourceId` 又回到 null。虽然 `dataTransfer` 里也写了 document id，但 drop handler 完全不读取它，只读局部 `drag.sourceId`（`tabs.ts:56-80`），因此 rerender 后 drop 不会执行 reorder。Workbench active 时 polling cadence 可到约 400ms，正常人工拖动很容易跨过一次刷新，这不是极端 race。

这与 `WorkbenchFrontend.md` 中“persistent renderer 保留 tab focus”的目标直接冲突。tab bar 应保持节点 identity，并只在 active tab 真正变化或确实不可见时 reveal；drag transaction identity 也必须独立于单次 render，不能寄存在 renderer-local 临时对象里。

**16. Context menu 的实现同时违反键盘、focus-return 与 viewport-edge 规范**

`ui/contextMenu.ts` 声明 `role=menu`，但打开后不 focus menu item，没有 ArrowUp/ArrowDown/Home/End/Enter 语义，也不恢复触发前 focus；位置直接使用 `clientX/clientY`，只 clamp 左上最小值，不根据 menu 实际尺寸避开右/下边缘。

`AgentProductUI.md` 已明确要求 context menu 是 viewport portal、自动避开 viewport 边缘、Escape/click-outside 后恢复 focus。这里不是“可选 a11y 优化”，而是现有组件没有实现自己的规格。

**17. Chat turn control 的 pending 状态会被任意 snapshot 提前清空**

Pause / Resume / Stop 会先设置全局 `state.chatControlBusy`（`mount.ts:2647-2683`），本意是让 Composer 与 header 在请求完成前进入 Pausing / Resuming / Stopping 状态。但 `applyWorkbenchSnapshot()`（`mount.ts:616-628`）对**任何**进入 UI 的 snapshot 都无条件 `state.chatControlBusy = null`。

外层 controller 本来就会持续 `refreshWorkbench()`；因此控制请求尚未完成时，只要另一张 snapshot 先到，按钮就会提前恢复可用，用户可以再次发送控制命令。现有测试只覆盖“control Promise 自己完成 -> 再 snapshot”的 happy path，没有覆盖 unrelated snapshot 插队。

pending state 应按 `(chatId, sessionId, operation/requestId)` 持有，并由对应操作完成或 authoritative snapshot 确认状态转移后清除；不能把“收到任意 snapshot”当成“当前控制请求已完成”。

**18. Chat 的 transient busy/error 仍是全局槽，多 Chat 下会互相污染**

持久 draft 与 attachment list 已经正确按 `composerDraftKey(chatId, mode)` 分槽，但若干短期状态仍挂在 shell 全局：`composerAttachmentBusy/Error`、`chatAmendBusy/Error`、`chatSendError`（`mount.ts:242-251`）。切 Chat 只清一部分 error，不改变仍在 flight 的 operation ownership。

具体后果是确定的：

- Chat A 正在读取附件时切到 B，`composerAttachmentBusy === true` 会让 B 的 Composer 也进入 Busy，并显示 “Reading attachment…”；A 的文件读取失败晚到后，错误也会写入当前 B 的全局 `composerAttachmentError`；
- Chat A 正在 amend 时切到 B，`chatAmendBusy` 会继续阻塞 B 的 Composer，直到 A 的请求结束；
- Chat A 的 send 在切到 B 后失败，`appendToChat().catch()` 无 chatId guard，直接设置全局 `chatSendError`，错误会出现在 B 的 Composer 下方。

这些状态应和 draft 一样归属 `(chatId, operation)`，或者由 ChatController 持有 per-chat transient state。不能只把 durable draft 分槽，而让 pending/error 仍然是单例。

**19. 多 Chat 只有 id index，rename 后非当前 Chat 仍退化成 `Chat N`，导航 identity 不完整**

**Phase 2 状态：已修复。** 审查时 `WorkbenchSnapshot.chats` 只有 `string[]`。因此 shell 给 Quick Open 构造 Chat item 时，只有当前已加载 Chat 能取到真实 `workbenchChat.chat.title`，所有非当前 Chat 都显示 `Chat 1 / Chat 2 / ...`；Chat document header 的 `<select>` 也采用完全相同的 fallback。

结果是 Rename Chat 只在该 Chat 当前 active 时有导航价值；一旦切走，用户无法通过自己命名的标题再识别它。两个或更多真实会话后，“Chat list / Quick Open Chat”虽然技术上存在，却没有稳定的人类可读 identity，这与 `ProductDeliverySpec.md §6.1` 的多 Chat / rename / Quick Open 组合语义不完整。

这里不需要再新增一套 title cache。上一节的 scaling 修复本来就需要给 snapshot 增加 Chat revision；可以直接把 `chats: string[]` 升为轻量 summary index，例如 `{chatId, title, updatedAt, lastSeq, activeTurn?}`。这样 Quick Open/header 能使用真实标题，同时 `lastSeq` 还能避免未变化 Chat 的完整 `getChat()`。

**20. Run / Debug 控制没有前端 in-flight 状态，重复请求失败还被静默吞掉**

Service Run 的 Pause/Resume/Step/Restart/Stop 按钮只按 backend `run.status + capabilities` 决定 disabled（`pages/run.ts:255-344`）；`mount.ts:2479-2519` 发出请求后不设置 pending state，错误也基本 `.catch(() => undefined)`。

后端 runtime 在第一次 Step 时会同步把 execution phase 从 `paused` 切到 `running`（`packages/agent/workbench/src/run/runtime/execution.ts` 第 215-238 行），所以第二次 Step 会被拒绝而不是执行第二步——目前不是“双步执行”正确性 bug。但 UI 在结果回来之前仍显示可点击，用户可以重复发送控制请求，失败也没有反馈。应做 per-run / per-control pending，而不是依赖后端拒绝重复命令。

**21. Launcher 徽章硬编码 "1"**

`mount.ts:1734` 只要存在 waiting interaction 就显示数字 `1`，数字不是由真实待处理数量计算。要么提供真实 count，要么只显示 attention dot，不要用伪计数。

**22. Collapse/Reopen 只保留 node，不保留一般 focus owner；Script/Resource 会被强制抢到 Composer**

`collapsePanel()` 本身没有销毁 document view，这一点是正确的；但 `openPanel()` 在展开后，只要没有 authoring lock 且 `state.view.activeTask === undefined`，就无条件调用 `focusComposer()`（`mount.ts:1760-1768`）。因此用户在 Script 或 Resource editor 中工作 -> collapse -> reopen 时，editor node/cursor/selection 虽仍存在，键盘焦点一定被移到底部 Composer。

现有测试 `Composer keeps its draft, node and focus across ... collapse` 只覆盖“collapse 前本来就是 Composer focus”的 happy path，所以不会暴露这个问题。更完整的交互 contract 应记录 collapse 前的 focus owner（至少 document/editor/composer + 可恢复 target），reopen 时优先恢复仍 connected 的原 focus；只有初次打开或原 target 已失效时才 fallback 到 Composer。

**23. Mutation error contract 不统一：一批真实用户动作失败后被静默吞掉**

当前错误处理并非产品统一选择：Script / Resource / Model Settings 大多把失败投影到 local/document error；但另一批同等用户可见的动作直接 `.catch(() => undefined)`，包括 Run Pause/Resume/Step/Restart/Stop（`mount.ts:2483-2519`）以及 Chat Rename/Archive/Branch/Select Branch/Edit/Regenerate（`2581,2605,2614,2624,2635,2645`）。Chat turn Pause/Resume/Stop 虽会清 pending，也不给失败原因。Tab preference / keybinding persistence 写失败同样直接吞掉（`465,497`），UI 会继续表现成“当前设置已生效且已保存”。

这与 `AgentProductUI.md §2.9` 已定义的三层错误模型不一致：对象级 mutation 应使用 local inline，Run/Resource 等执行状态应留在 document state，只有跨 document 故障才进入 global notification。无需增加 toast；需要的是每个 controller 对 mutation 统一返回 `pending/succeeded/failed`，并把 failed 留在对应 owner，附带 Retry/Reload 等 next action。Preference store 失败则必须保留“未持久化”状态或重试队列，不能把内存成功等同于 durable success。

**24. Visible document 回收正确，但 backing state 没有跟随 owner 生命周期回收**

`documentViews` 本身会在 tab 集合删除后 `destroy + delete`，这点实现是正确的；问题在于同一 document/chat/run 的其他 backing state 并不归这个 lifecycle 管理：

- Chat archive 成功后不会清理该 chatId 的 `composerDrafts`、`composerInputHistory`、`composerAttachmentDrafts`、`chatScroll`。其中 attachment draft 每个 Composer key 允许合计 12 MiB，image 以 base64 string 保存在内存；归档多个含附件草稿的 Chat 后，这些已不可达状态会一直留到整个 Workbench unmount；
- Formal Run tab 关闭后，generic `closeWorkbenchDocument()` 只从 `state.documents` 删除 document（`mount.ts:2011-2036`）。仓库内没有 `state.serviceRuns.delete(runId)`；`runCompareTargets` 也只在用户显式清 compare 时删除。因此打开/关闭过的完整 Run projection 仍常驻 mount lifetime，compare state 也可继续引用已经没有 document 的 Run。

需要把“document close/archive”定义成 owner lifecycle transition，而不是只删 tab/view。可恢复的 durable backend entity 不等于其前端缓存必须永久保留：关闭 Run 后可按需重新 `getRun()`；archive Chat 后至少应释放大 attachment draft/transient scroll/busy state。若未来支持 unarchive 并要求恢复 draft，应由明确的 durable draft store 承担，而不是依赖不可见的内存泄漏恰好保留。

### 轻微 / 可访问性与细节

- **模态层无 focus trap**：resource unsaved dialog 虽有 `aria-modal=true` 并初始 focus Save，但 Tab 可逃出；Settings 既非 modal 语义也没有可靠的初始 focus。
- **Quick Open ARIA 关系不完整**：普通 `<input>` 配 `role=listbox/option` + `aria-selected`，但没有 combobox / `aria-controls` / `aria-activedescendant` 关系，键盘视觉 selection 不等于可访问 selection。
- **Quick Open 重开保留上次 query**：关闭 palette 不清 `state.ui.paletteFilter`；如果目标是 VS Code Quick Open 语义，应在正常 reopen 时重置，命令模式显式初始化 `>`。
- **关闭 pinned tab 无反馈**：Script/Chat 为 pinned，`workbench.closeDocument` 对 pinned document 静默 ignored；快捷键触发后用户无法判断是命令无效还是 tab 不允许关闭。
- **resize handle 无键盘路径**：只有 pointer drag，没有键盘调宽与 reset affordance。
- **触控目标偏小**：tab close、chat message action、debug button、breakpoint slot 都明显小于常见 40px 左右触控目标；桌面优先产品可降级处理，但不应声称 touch-friendly。

> “面板默认展开”本身不再列为缺陷：现有产品架构明确把 Workbench 默认展开作为产品意图。是否跨刷新记忆 collapsed state 是另一个产品决策，不应混为一谈。

## 二、异步状态 ownership 审计

这轮继续审查后，最值得建立的不是更多局部 guard，而是一条统一不变量：

> **任何异步结果写回 UI state 前，必须证明自己仍然拥有发起时的 document/chat/request generation。**

当前代码对此执行不一致：

- 做对的：Untitled Script draft adapter 用 `draftQueue` 串行化快速写入；Build 在应用 proposal 前验证 Script source/name 未变化；`appendToChat` / `amendCurrentChat` 校验 chatId；`validateResourceDraft` / `saveResourceDraft` 校验最新 `draftSource === source`；draft load/discard 使用 object identity guard。
- 没做的：workspace rebind/snapshot identity、snapshot freshness、同 Chat reload、named Script save、多个 Chat mutation / create intent、Model Settings save、Automation open/reveal、Resource open/rename/close、Chat control pending ownership 等。

因此问题不是“Promise 太多”，而是不同子域各自临时发明 freshness guard，没有统一 request identity / generation / cancellation 模型。

另外还有四类值得清理的边界问题：

1. `workbenchActions.validateResource/saveResource/reloadResource` 与 editor 实际使用的 `validateResourceDraft/saveResourceDraft` 是两套近重复管线。前一组目前从 page 侧看不到实际调用，而且 completion 仍直接用捕获的旧 `current` 回写。与其维护两套，不如删除死 action 或收敛成一个有 freshness guard 的 Resource document controller。
2. tab preference / keybinding mutation 每次都 fire-and-forget `store.write(...)`，底层 store 只是直接 `chrome.storage.local.set`，没有应用层 write queue / generation。当前测试 fake store 都立即 resolve，没有覆盖延迟或乱序写。这里暂不定性成 Chrome 已复现的数据损坏，但 contract 没有保证 last-write-wins，应该补串行写测试或明确 store 自身必须 serialize。
3. **Workbench snapshot 的 Run payload 随历史无界增长**：backend `runService.list()` 直接返回全部 Run（`run/service.ts:146`），facade 每次 snapshot 原样带上 `runs: runList()`；单个 Run 又可携带 Program projection、current node、action、output/failure/controls。当前 Run retention/cleanup policy 明确尚未定义，所以历史数量没有产品层上限。Workbench active 时 controller 默认约 400ms cadence，意味着历史越长，每次 refresh 的序列化、transport、adapter mapping 与 GC 成本都会单调增长。Snapshot 应拆成 `activeRuns` 的详细投影 + paged/summary `runHistory`，或者至少提供 revision/delta；不能把完整 durable Run history 当高频 heartbeat payload。
4. **Active Chat 仍以完整 transcript 做高频 pull，没有利用已经存在的 event sequence**：`setWorkbenchSnapshot()` 每次接受 snapshot 都会再次 `loadChat(state.chatId)`，进而调用 `getChat(chatId)`；`WorkbenchSnapshot` 只有 `chats: string[]`，没有每个 Chat 的 `lastSeq`，因此前端甚至无法判断当前 Chat 是否发生变化。`chatGet()` 返回完整 `ChatDocumentView`，adapter 会重新 map branches / turns / blocks；`acceptWorkbenchChat()` 又对全部 `chat.blocks` 做 `JSON.stringify` fingerprint。Backend Chat 自身其实已经有 monotonic `lastSeq`，repository 也已经保存并暴露 `events(chatId)`，但 Workbench facade / transport 没有对应的 Chat delta route。于是 active Chat 越长，每次外层 snapshot 的 follow-up refresh 就越贵，复杂度至少是 O(active transcript)；流式期间又恰好处于高频 active cadence。修复至少应把 `chatId -> lastSeq`/updated revision 放进 snapshot，未变化时不再 `getChat`；进一步可暴露 `chatEvents(chatId, afterSeq)` 或等价 delta，把 reconnect/replay 已有的 event-log 能力直接用于 UI 增量投影，并用 `lastSeq/activeBranchId` 取代全 transcript `JSON.stringify` fingerprint。

## 三、UI 代码可维护性评估

总体：package / page / editor / shell 的大边界是合理的；真正的问题集中在 shell composition root 内部没有形成同等清晰的子域 ownership。

### 做得好的

- **依赖方向基本干净**：shell 通过 `WorkbenchPageFactories` 注入 page；UI common 不拥有 transport；Workbench document service 是明确 typed boundary。
- **纯函数状态内核质量较好**：`documents.ts`、`keybindings.ts` 的核心转换易测，document close 也用判别结果而非隐式 side effect。
- **持久 document view 已经形成正确方向**：CodeMirror、Composer、Chat root 都不是每次 snapshot 完整 remount；Chat 甚至专门保留正在 edit 的 message subtree、rename header、HITL card。
- **已有若干正确的并发保护范例**：Untitled draft queue、Build source guard、Resource draft source guard，说明无需引入大框架也能建立正确的 ownership primitive。

### 主要侵蚀点

**1. `mount.ts` 是 3352 行的 god closure，状态 owner 与 composition root 混在一起**

同一个 closure 同时持有：document/tab、keybinding、model settings、resource lifecycle、Script lifecycle、Chat session、Run controls、Build、global overlay、resize、focus/keyboard routing 等状态。问题不只是“大文件”，而是异步 continuation 都直接捕获同一坨可变 `state`，因此很难回答“这个 Promise resolve 时还有没有资格改这部分 state”。

典型症状包括 `closeOthersQueue` 手工续传异步关闭流程、全局 `chatControlBusy`、单槽 `workbenchChat`、Model Settings 在原对象上原地 mutate，以及不同 action 各自写一套 freshness 判断。

拆分目标不应该按“文件行数”机械切，而应该按 owner：例如 `ChatController`、`ScriptDocumentController`、`ResourceDocumentController`、`OverlayController`、`KeybindingController`。composition root 只协调这些 owner，不直接承载它们的 mutable lifecycle。

**2. 渲染策略是“持久 view”与“全量重建 + 事后修复”混合**

Document body 已经逐步走向 persistent view；Composer/Chat 的实现证明这种方式可行。但 tab bar / Settings / Quick Open 仍在每次刷新重建 DOM，再靠 `overlayReturnFocus`、`composerHasFocus`、palette auto-focus 等补丁恢复现场。

混用两套策略意味着每新增一个有状态控件，都要手工决定它属于哪一套，并补一批 focus/scroll/selection 保护。应把“稳定 node identity”作为所有有交互状态 surface 的默认约束，而不是特殊优化。

**3. shell 没有统一 command bus / interaction stack / async request identity**

`dispatchEditorShortcut()` 通过 `body.querySelector` 找 editor，再合成 `KeyboardEvent` 来跨组件调用 rename/definition/reference；context menu 自己挂 document listener；global overlay 又维护另一套 Escape 状态；异步 action 直接 Promise.then 回写共享 state。

这三个现象本质上相同：组件之间缺少显式协议，只能借 DOM/event/shared closure 传递控制。应统一成：

- typed command dispatch，而不是 synthetic keyboard event；
- transient surface stack，而不是每个组件单挂 document listener；
- request token / generation，而不是每条 Promise 手写 `if (state.x === captured)`。

**4. Resource async API 存在重复/半废弃路径**

`validateResource/saveResource/reloadResource` 与 `validateResourceDraft/saveResourceDraft` 重复实现 update -> validate/save -> state merge -> error mapping。实际 Resource editor 使用的是后者，前者从 page 侧看当前没有调用。重复路径不仅增加代码量，还让已经修过的 stale guard 只存在于其中一套。

删除无 owner 的 action 比继续“补齐两边”更可维护。

**5. `CommandPort` 混入 shell-local presentation intent，形成假 facade / 假 owner**

`CommandPort` 同时声明 `navigate/collapse/openDeveloper/closeDeveloper/resize`（`contracts/product.ts:325-329`），看起来这些行为由外层 ProductController 拥有；但真实 controller 对这五个 command 全部是 no-op（`product_controller.ts:1293-1297`）。实际状态与行为仍由 `mount.ts` 自己完成：collapse 直接改 `state.collapsed`，Developer toggle 直接改 `state.ui.devEnabled`，resize 直接改 `state.width`，只是额外把 intent 发给一个不处理它的 port。

`resize` 的断裂最明显：shell 支持 `initialWidth` 并在 pointerup 发 `commands.resize(width)`，但 ordinary page / New Tab 两条真实 mount 都不提供 restored `initialWidth`，controller 的 `resize` 又是 no-op，因此拖宽只在当前 mount 生命周期内存在。这里不一定要求产品必须持久化宽度，但 contract 至少不应伪装成“外层已经接管”。

建议拆开：真正跨 Product/backend 边界的 command 留在 Product command port；Workbench-local navigation/presentation 由 shell 自己的 typed action/controller + preference store 拥有。若 width/collapse 需要持久化，就给 Workbench presentation preference 一个明确 store；若不需要，删除 `resize/collapse` 的假外发。Developer surface 同理，不要一边 local state 生效、一边向 no-op owner 发事件。

### 次要观察

- `ui/common.ts` 的 `el` / `h` 同构 helper 已在 Phase 4 收口为单一 `el`，public barrel 也不再导出 `h`。
- Workbench 当前明确是 English-only surface；Phase 4 已删除无效的 mount `initialLocale` 与 handle `setLocale()` 假配置入口，保留内部 `uiText` seam 但不再伪装成已支持运行时 locale 切换。
- `styles.ts` 仍约 2600 行，但当前实际是“base/semantic 层 + 2026 IDE reset override 层”的有序 cascade，同一 shell/editor/chat/run/overlay owner 分散在前后两层。Phase 4 **不机械按 owner 搬文件**，因为这会重排 cascade 并改变最终 selector precedence；后续若整理 CSS，应先建立显式 layer/cascade contract，再按 owner source 拆分。这不是 Phase 4 blocker，也不能以文件行数为理由继续结构调整。
- `WorkbenchSnapshot` 没有 revision/version，使 UI 无法从 contract 层判断 freshness；这不是纯前端实现细节，typed boundary 本身需要补语义。

## 四、规格漂移 / 文档自身冲突

这轮审查确认有几处不能只修代码，否则后续实现会继续被旧文档拉回去：

1. **Escape**：`ProductDeliverySpec.md` 把 Escape 定义为 close top transient surface；`AgentProductUI.md` 明确说不连带关闭 Workbench；`WorkbenchFrontend.md` 仍写着“关闭最高层 overlay，再考虑 collapse Workbench”。后者应统一掉。
2. **浏览器保留快捷键**：`ProductDeliverySpec.md` 自己规定了 `Ctrl/Cmd+Tab`、`Ctrl/Cmd+W` 等 IDE 默认键，但宿主是 Chromium content script，不具备完整桌面 IDE 的键盘所有权。规格必须先尊重宿主能力。
3. **Persistent renderer**：`WorkbenchFrontend.md` 明确要求保留 tab focus / overlay return focus，但现实现仍重建 tab/overlay。这是实现落后于规格，不应把“重建 + restore”当另一种同等合法路线。
4. **Context menu**：`AgentProductUI.md` 已明确 viewport edge avoidance 与 focus restore；当前 `contextMenu.ts` 未实现，不是待讨论的设计偏好。
5. **默认展开**：现有架构文档已经明确 Workbench 默认展开，因此旧 review 中将默认展开定性为问题是审查稿自身错误，已删除该结论。
6. **Formal Run 实现状态曾被写得过早（Phase 2 已闭环）**：审查时 `AgentProductInteraction.md §18` 已把 Formal AutomationRun 从 gap list 中移除，但 frontend reload 尚不能从 authoritative active Run projection reattach unseen Run，Recent Run 也仍走 legacy Task history。Phase 2 已补齐 active-only snapshot、reload rebind、bounded Workbench-native Run history + `getRun(runId)`，因此 Architecture/Runtime 文档现在可以恢复“frontend projection 已完成、retention policy 仍待定义”的结论。
7. **Credential Settings trust boundary 未写清**：`SecurityAndCredentials.md:207-217` 一边禁止普通 Product/Workbench 暴露 API key，一边允许 “Settings 输入 API key”，但没有规定这个 Settings 必须运行在 extension-owned origin。对 `<all_urls>` content Workbench 而言，这个遗漏会直接导致 secret input 落进 hostile-page-readable DOM。文档必须明确：content surface 只能显示 credential status/open-settings intent；secret value 只允许进入 trusted extension surface，并且永不回流普通 page projection。
8. **HITL/UI authority contract 缺失**：现有安全文档覆盖 endpoint capability、interaction token、credential/redaction，却没有定义“content page 上什么事件有资格代表用户授权”。对 arbitrary-page Workbench 必须明确区分 page-controlled DOM event 与 trusted user decision；interaction token 只解决 freshness，不能当 user-authenticity proof。Approval / recovery 等高权限决定需要统一的 UI authority boundary，不能直接由任意 DOM click 映射到 backend command。
9. **Product projection 的 confidentiality / integrity trust boundary 未定义**：现有 redaction 关注“哪些 secret 字段不应显示”，但没有回答“显示后的普通 Chat/Script/Run/Resource 内容是否允许当前网站 JavaScript 读取/改写”。对浏览器 Agent 而言，当前网站本身必须被视为 potentially hostile；用户私有 workspace projection 与 HITL authorization text 不能放在 page-readable/page-mutable trusted UI 里。规格需要区分 low-authority page overlay 与 extension-owned trusted projection/confirmation surface。

## 五、测试与验证缺口

旧结论“`mount.ts` 本身几乎是测试真空”不准确。Workbench shell 已有大量通过 `mount()` + JSDOM 驱动的行为测试；`workbench.test.ts`、`shell.test.ts`、`persistence.test.ts` 合计已是数千行，当前 shell/editor/pages test case 规模超过 100 条。

真正缺的是 **browser semantics gate** 与 **并发 adversarial tests**：

- ordinary `<all_urls>` content Workbench DOM 中不存在 API Key/credential secret input/value；凭据只能在 extension-owned settings surface 输入，保存后普通页面只能看到 configured/missing 状态；
- hostile page 对 open/closed content UI 的 synthetic `input/change/click` 不能发送 Agent prompt、触发 Automation/Run control，也不能 resolve Approval/Recovery；高权限 HITL 的最终确认必须具备可验证的 trusted-user / extension-owned authority；
- hostile page 不能读取 Chat transcript、Automation/Resource source、Run output 等 workspace-private projection；也不能改写用户用于决定 Approval/Recovery 的 effect/risk/evidence 文案。安全 gate 必须同时覆盖 trusted rendering 与 trusted input；
- 真实 Chromium 保留快捷键到底哪些能收到；
- document capture / shadow DOM composed path / focus / IME 的真实行为；
- backdrop、context menu、modal 的 focus return 与 tab trap；
- tab overflow、窄 viewport、context menu 边缘定位、resize 手感；
- snapshot A/B 乱序返回；同 chat getChat A/B 乱序返回；
- Chat A mutation pending 时切到 Chat B；
- Chat A attachment/amend/send pending 时切到 Chat B；
- Script Save(A) pending 时继续编辑到 B；
- Resource load/close/rename pending 时继续关闭、重开或编辑；
- Automation Open(A/B) 乱序返回；
- reload 时 backend 已存在 active AutomationRun，但 frontend `serviceRuns` 为空；
- 长 Chat 在连续未变化 snapshot 下不应重复 `getChat` / map / fingerprint 整份 transcript；`lastSeq` 增长时只拉取对应增量；
- mounted page 从 workspace A rebind 到 B，同时 A 的 snapshot/document request 仍可能晚到；
- Workbench unmount/remount 时未发送 Composer text/attachment draft、active document、composer mode、width 恢复；
- Model Settings Apply(A) pending 时继续编辑到 B；
- tab/keybinding store delayed/out-of-order write；
- Run control double-click / keyboard repeat 的 pending UI 与失败反馈。

因此建议新增少量真实 Chromium integration test，重点覆盖“JSDOM 无法证明的浏览器所有权”；同时在 unit test 中大量使用 deferred Promise，主动控制 resolve 顺序。并发测试无需真的上浏览器，绝大多数 stale-response bug 在 JSDOM harness 中就可以稳定复现。

## 六、修复优先级建议

1. **先封堵 content UI trust boundary**：同时修 S1 credential confidentiality、S2 command authority、S3 projection/HITL integrity。API Key field/value/transport 立即移出 ordinary `<all_urls>` Workbench，完成 extension-owned Model Settings；privileged content commands 建立统一 trusted-event authority gate；高风险 HITL 最终确认必须使用 page 无法读取/改写其授权语义的 trusted rendering surface。单独改 closed ShadowRoot、单独加 `event.isTrusted` 或只依赖 interaction token 都不足以关闭这些 blocker。
2. **再修 identity / 数据正确性**：workspace rebind isolation、Composer draft durability、Script save lost-update、Resource lifecycle lost-update、Chat mutation/transient ownership、Automation open generation、snapshot/getChat freshness、Model Settings non-secret save generation。它们会跨 workspace 串状态、吞未发送输入、串错 document 或让 authoritative state 倒退，优先级高于视觉细节。
3. **补上 Formal Run frontend truth**：从 authoritative `snapshot.runs` reattach active Run，把 Recent Run 从 legacy Task history 迁到 Workbench AutomationRun history；同时把高频 snapshot 从“完整 Run 历史”收敛为 active detail + history summary/delta。
4. **再统一 transient interaction ownership**：Escape、context menu、Settings dirty close、focus return / focus trap；同时修正冲突规格。
5. **统一 persistent renderer**：先把 global overlay 与 tab bar 收敛成稳定 view，消除后台刷新导致的 focus/selection/scroll 回归。
6. **收敛 `mount.ts` owner**：按 Chat / Script / Resource / Overlay / Keybinding 等真实职责抽 controller/state，不为“文件大”机械拆 package，也不把单层目录升级成新包。
7. **清理重复 API 与 synthetic event bridge**：删除未使用的 Resource async action，提供 typed editor commands；补 per-run pending control。
8. **最后补 browser + adversarial concurrency gate**，用测试固定上述 ownership invariant，再处理 touch target、ARIA 细节等 P2 问题。

## 七、遗留风险

- API Key exposure、workspace projection exposure、HITL DOM tampering 与 synthetic UI command path 都已从静态 DOM/handler/controller 调用链确认，不依赖“页面是否友好”；真实 Chromium gate 仍需验证迁移后 ordinary page DOM 不再承载 secret/private projection、hostile page 无法篡改授权语义或以 synthetic event 进入 privileged command port，并验证 extension-owned Settings/HITL route 的实际流程。
- 本审查仍是源码审查，没有在真实 Chromium 中复现 F12、浏览器保留快捷键、context-menu Escape、IME 与窄 viewport；这些需要 browser gate 最终定性。
- tab/keybinding persistence 的“写乱序”目前只确认应用层没有 serialization contract，未确认 Chrome storage 会在当前实现中实际倒序落盘；应以 delayed fake store + 实际 Chromium 两边验证。
- Run/Debug 重复命令已追到 backend runtime：重复 Step 不会执行两步，第二个请求会因 runtime phase 已变而失败；仍需验证 Pause/Stop 在真实 executor 下重复请求的 UX 与幂等性。
- Automation A/B load race 已从静态调用链确认；仍应补 deferred Promise 单测，把“较老 load 永远不能覆盖较新选择”固化成回归门禁。

---

## 八、实施必须保持的全局不变量

后续 agent 不能把 24 条问题拆成 24 个互不相关的 if/guard。实现应围绕以下不变量收敛；只要某个方案破坏其中任一条，就不算正确修复。

### 8.1 Trust boundary

```text
host page / page JS                      untrusted
content Workbench shell                  low-authority projection/control surface
extension-owned page / side panel        trusted UI surface
backend Workbench service                authoritative state/operation owner
```

1. `<all_urls>` 宿主网页默认视为 potentially hostile，不能因为当前常用网站可信而放松 contract。
2. API key / token / credential value 永远不能进入 ordinary page-side Workbench DOM、state 或 page-side transport payload。
3. ordinary content surface 上所有能产生 backend side effect/control-plane change 的命令必须经过统一的 trusted-user authority gate；synthetic DOM event 不能直接变成 privileged command。
4. Approval / irreversible Recovery 等高风险 HITL 的**最终授权语义与最终确认控件**必须位于 page JS 无法读取/改写其内部 DOM 的 trusted rendering surface。interaction token 只证明 freshness，不证明用户身份/意图。
5. page-side Workbench 若继续展示 Chat/Script/Run/Resource 私有 projection，Shadow DOM 至少必须 closed，且不得把内部节点/secret reference 暴露回 page。closed ShadowRoot 是 projection hardening，不替代 2-4。

### 8.2 Workspace identity

任何 workspace-scoped state 都必须显式属于一个 workspace identity，包括 controller、document state、draft、preferences、Run/Chat cache 与 in-flight request。**binding 从 A 变成 B 时，默认策略是销毁并 remount workspace-scoped Workbench；不做逐字段热切换。**旧 workspace request 晚到后必须因为 owner 已销毁而无法写入 B。

### 8.3 Async ownership

所有异步 completion 在写 UI state 前必须证明：

```text
same workspace
&& same logical owner (chat/document/run/settings)
&& request/generation still current
&& captured source/revision still matches when operation requires it
```

建议每个 owner 使用 monotonic generation/request token；禁止把“最后 resolve 的 Promise”当事实来源。snapshot refresh 需要 single-flight/coalescing 或 response generation，不能并行后 last-resolve-wins。

### 8.4 Local draft 与 durable state

- backend CAS 保护 persisted revision，frontend generation 保护请求发出后的本地新编辑；二者不能互相替代。
- 保存成功只确认**实际提交的那一版**；当前 buffer 若已继续变化，仍然 dirty。
- Reload/rename/close 只能消费发起时有权处理的版本，不能吞掉请求发出后的新输入。
- Composer text draft 属于 durable presentation state。attachment bytes 不得以大段 base64 直接塞进 `chrome.storage`; 需要 staged/blob reference 或等价安全持久化。

### 8.5 Document lifecycle

`open -> ready -> mutate -> close/archive` 是 owner lifecycle，不只是 tab DOM 生命周期。close/archive 时必须同时处理 view、transient state、cache、pending operation、compare/scroll/draft retention policy。durable backend entity 可重新 `get`，不是前端永久缓存的理由。

### 8.6 Projection 与增量刷新

- 高频 snapshot 只携带高频需要的 summary/active detail，不携带无界完整历史。
- Chat index 至少包含稳定的人类 identity 与 freshness，例如 `chatId/title/updatedAt/lastSeq`。
- 未变化 Chat 不重新拉整份 transcript；增长时优先消费 event delta，seq gap 才 full refresh。
- Formal Run active detail 与 historical summary 分离；Run history 不进入 heartbeat full payload。

### 8.7 Persistent interaction state

streaming/background refresh 不得破坏：focus、IME composition、selection、editor cursor、tab drag transaction、Quick Open keyboard selection、Settings 编辑、scroll anchor。能保持 node identity 的 surface 默认采用 persistent/keyed renderer，而不是 `innerHTML=''` 后手工猜恢复现场。

### 8.8 Error semantics

所有用户可见 mutation 都有 `pending / succeeded / failed` 语义。失败按 `AgentProductUI.md §2.9` 留在 local inline/document/global owner，不 silent catch；成功默认不 toast。持久化 write 失败不能把内存成功伪装成 durable success。

---

## 九、分阶段实施计划

后续 agent 按以下 **6 个阶段**推进。阶段内允许拆成多个小提交，但不得跳过前置阶段去做纯整理。

### Phase 0 — 封堵 content UI trust boundary

覆盖：S1、S2、S3。

实施状态（2026-09-09）：**已完成**。真实 Chromium hostile-page gate 覆盖 closed projection/credential secrecy、synthetic event authority、低权限 navigation、extension-owned Model Settings、Approval/Recovery trusted confirmation；同时补齐 closed ShadowRoot 下 atomic pointer pass-through。当前完整 `pnpm test` 通过。

必须完成：

1. ordinary content Workbench 删除 API Key input/value/state/`configureModel(apiKey)` 路径；这里只显示 credential configured/missing 与 `Open Model Settings`。
2. 完成现有 `MSG.OPEN_MODEL_SETTINGS -> chrome-extension://.../newtab.html?rpaModelSettings=1` route，让 query flag 真正打开 extension-owned Model Settings，并在那里完成 credential entry/save。
3. page-side Workbench host 改为 closed ShadowRoot（或等价不可由 page JS 遍历内部节点的 projection boundary），且 mount/test API 不重新暴露其内部 root 给 page world。
4. 为 content-surface privileged command 建立**统一** authority wrapper。UI event provenance 必须进入 command boundary，synthetic click/input/change 不能发送 Agent prompt、Automation/Run control、authoring/control-plane mutation。
5. Approval / irreversible recovery 等最终 HITL confirmation 迁到 extension-owned trusted surface；page-side card 可以提示“需要确认/打开确认”，但最终 effect/risk/evidence 与确认控件必须由 trusted surface 渲染。

验收：

- hostile fixture page 无法读取 API key、Chat/Script/Run/Resource private DOM；
- `.click()` / synthetic keyboard/input 无法产生 privileged command；
- hostile page 改不了最终 HITL effect/risk/evidence 文案；
- 用户真实点击普通低权限 navigation 仍正常；
- extension-owned Model Settings 与 HITL confirmation 可真实打开、保存/确认并返回正确状态。

### Phase 1 — 收敛 workspace / async identity，消灭 lost-update

覆盖：Findings 4-8、10、12、17-18，以及 Settings 非 secret mutation race。

实施状态（2026-09-09）：**已完成**。workspace remount、snapshot/Chat request ownership、Script source/load generation、Resource load/mutation/closing generation、Settings input generation 均已有 deterministic deferred-Promise regression；Script/Resource/Settings 回归均先在旧实现稳定失败，再随最小 correctness 修复转绿。generation ownership 仍留在当前 shell composition owner，controller/owner 的结构提取继续留给后续纯 maintainability 阶段，不在 Phase 1 提前展开。当前完整 `pnpm test` 通过。

必须完成：

1. workspace binding 变化改为 unmount old workspace-scoped UI/controller/store -> mount new workspace；删除/收掉当前 no-op `setWorkspace()` 热切换假 contract。`snapshot.workspace` 仍需校验，旧 workspace response 直接拒绝。
2. Workbench snapshot refresh single-flight/coalesced，并带 frontend request generation 或 backend monotonic revision；旧 response 不得进入 `applyWorkbenchSnapshot()`。
3. ChatController 统一持有 active selection generation、per-chat document/transient state。initial load、resolve-for-send、create、archive、switch、rename、branch/select/edit/regenerate、Build transcript completion 全部使用同一 ownership primitive。
4. ScriptDocumentController 持有 source/load/mutation generation。Save/Reload/Validate/Open/Reveal completion 按 captured generation/source 写回；不得整体覆盖请求发出后的新 buffer。
5. ResourceDocumentController 持有 load/mutation/closing generation；close while loading、reopen、rename、close pending + continued edit 都有确定语义。
6. Model Settings 的非 secret Apply 使用 input generation；旧 save completion 不能把较新输入标成 saved。

必须新增 deferred-Promise tests，至少逐条固定本文列出的 A/B resolve 顺序。**先写能稳定失败的回归测试，再修实现。**

### Phase 2 — 补齐 Formal Run / Chat typed projection 与 scaling contract

覆盖：严重 9、中等 19、异步审计中的 Run/Chat 全量 payload 问题。

实施状态（2026-09-09）：**已完成**。`WorkbenchSnapshot` 已收敛为 Chat summary + active/non-terminal Run detail；100+ terminal Run 通过独立 bounded `runHistory` 分页读取，历史详情用 `getRun(runId)`。Chat 使用 `{chatId,title,updatedAt,lastSeq}` identity：unchanged snapshot 不请求 transcript，连续增长走 sanitized `chatEvents(afterSeq)` delta，seq gap/branch structural change 才 full `chatGet`；Chat retention 同时补上 replayable-tail invariant。Formal Run 在 reload 时从 authoritative active projection rebind，Recent Run 已迁到 Workbench-native history；已绑定 Run 从 active snapshot 消失时通过独立 `getRun` 收敛 terminal detail，不把 terminal history 塞回 heartbeat。两个 renamed Chat、active Run reload、historical reopen/Restart、unchanged/delta/gap Chat、100+ Run scaling、真实 Chromium terminal Run 收敛均有 deterministic regression；当前完整 `pnpm test` 通过。

目标 contract：

- `WorkbenchSnapshot` 不再承担完整 Run history；只包含 workspace/revision、Chat summary index、active turns、active/non-terminal Run detail 等高频状态。
- Chat summary 至少有 `{chatId,title,updatedAt,lastSeq}`；Quick Open/header 不再使用 `Chat N` 作为正常 identity。
- Chat document refresh 使用 `lastSeq`。未变化不请求；有增量时走 `chatEvents(chatId, afterSeq)` 或等价 delta；发现 gap/branch reconstruction 不足才 full `chatGet`。
- Formal Run reload 从 authoritative active Run projection 重新 bind Run document。
- Recent Run 读取 Workbench-native Run summary/index；打开历史项用 `getRun(runId)`，绝不转到 legacy `TaskHistoryEntry/openHistoryTask`。
- Run history 通过独立 bounded/paged summary query 按需读取；retention policy 与“高频 snapshot payload”分开，未定义 retention 时也不能把所有历史塞回 heartbeat。

验收至少包含：reload active Run、restart 后 historical Run reopen、两个 renamed Chat 的 Quick Open、长 Chat 连续无变化 snapshot 不触发 full get、seq 增长 delta、seq gap full refresh、100+ historical Run 不扩大 active heartbeat payload。

### Phase 3 — Presentation durability 与交互语义

覆盖：严重 1-3、11；中等 13-16、20-24；轻微项中与 keyboard/focus/modal 直接相关的部分。

实施状态（2026-09-09）：**已完成 correctness 实施，允许进入 Phase 4。** workspace-scoped presentation store 已统一 width、active document、tab order/pin、activeChatId、composer mode 与 per-chat/per-mode draft，并使用 serialized/coalesced write；attachment draft 改为 extension-owned staged reference，presentation 只持有小型引用；Settings/Quick Open/tab bar 已改为 persistent renderer。Escape/focus return、统一 context menu、editable/composition/shortcut ownership 均已有 deterministic regression，浏览器保留的 `Ctrl/Cmd+Tab` / `Ctrl/Cmd+W` 不再作为默认 content binding。Run mode 不再接受会被丢弃的自由文本；Chat/Run mutation 使用局部 pending/error owner；无真实 count 的 Launcher 只显示 attention dot；archive/close 回收 Chat draft/attachment、Run cache/compare/mutation backing state。Workbench package typecheck + 217 tests、全仓 `pnpm typecheck`、完整 `pnpm test:extension` 均通过。真实浏览器的 focus/IME/drag/context-menu/narrow-viewport gate 仍归 Phase 5，不在此阶段提前做重复验收。

必须完成：

1. 建立 workspace-scoped `WorkbenchPresentationStore`（名称可调整，但 owner 必须单一），统一持久化 width、active document、tab order/pin、activeChatId、composer mode、per-chat/per-mode text draft；write 使用 serialization/coalescing，保证 last-intent-wins。
2. attachment draft 使用 staged reference，不把最高 12 MiB base64 直接放 `chrome.storage`；archive/discard 后按 retention policy释放。
3. Settings/Quick Open/tab bar 改为 persistent/keyed renderer；后台刷新不替换 active input、drag transaction 或 keyboard selection。
4. Escape 只退出最上层 transient/authoring capture，不裸键 collapse Workbench；collapse 使用明确 button/command。collapse/reopen 恢复原 focus owner，而不是无条件 Composer。
5. Context menu 进入统一 transient surface/focus stack，实现 viewport-edge positioning、keyboard menu semantics、focus return。
6. global shortcut 先做 editable/composition/ownership gate。浏览器保留的 `Ctrl/Cmd+Tab`、`Ctrl/Cmd+W` 不再作为 content Workbench 默认绑定；close/MRU command 仍存在于 command registry/Command Palette，并允许用户设置经过冲突检查的可达 binding。
7. Run mode 在有 typed Run input contract 前**不接受会被丢弃的自由文本**；应禁用/隐藏 textarea 的 Run 输入语义并提供明确 Run action。若现有 backend typed input 已能完整消费，则可以接上，但不得自行发明字符串到 input record 的隐式转换。
8. Run/Chat mutation 增加 per-operation pending/error owner；Launcher badge 使用真实 count，无法提供 count 时改 attention dot。
9. close/archive 时回收 backing state：archived Chat 的 transient/large attachment state、closed Run cache/compare target 等必须释放或进入明确 durable store。

### Phase 4 — Owner-oriented maintainability 收口

只有 Phase 0-3 的 correctness tests 绿后才做。

实施状态（2026-09-09）：**已完成，允许进入 Phase 5。** `PresentationController` / `KeybindingController` 已接管持久化与 hydration lifecycle，并删除 shell-local `CommandPort` 假 facade；Chat 由 `ChatController` 统一持有 selection/load generation、persistent view、mutation/control/send/amend request state 与 scroll/backing lifecycle；Script 与 Resource 分别由 `ScriptDocumentController` / `ResourceDocumentController` 持有 document/source/load/mutation/close lifecycle。Resource 原先两套 validate/save async 管线已合并为 controller 单一路径，并新增 late validate/save、close+edit reattach regression。SourceEditor 新增 typed command API，Script/Resource persistent `DocumentView` 直接转发 command/range reveal，`mount.ts` 不再通过 editor DOM query + synthetic `KeyboardEvent` 跨组件调用。`el/h` 重复 helper 与无效 `initialLocale` / `setLocale()` public option 已删除。`styles.ts` 因 base + IDE-reset 两层 cascade 交错而按停止条件保留单文件，避免为了行数重排 CSS precedence。当前 Workbench **233/233**、全仓 `pnpm typecheck`、`pnpm test:extension`（content **114/114** + Workbench **233/233**）与 `git diff --check` 均通过；真实 Chromium focus/IME/shortcut/drag/context-menu/narrow-viewport、long-history browser regression 与完整 `pnpm test` 仍按计划归 Phase 5。

目标不是“把 3352 行拆小”，而是让 mutable lifecycle 有唯一 owner：

- Chat state + requests -> ChatController；
- Script source/document lifecycle -> ScriptDocumentController；
- Resource lifecycle -> ResourceDocumentController；
- presentation/preferences/focus -> Presentation/Overlay owner；
- keybinding registry/persistence -> Keybinding owner；
- `mount.ts` 只做 composition/mount/unmount 与 owner 间协调。

同时完成：

- 删除 Resource 重复/死 async action，而不是维护两套；
- 移除 `CommandPort` 中 `navigate/collapse/openDeveloper/closeDeveloper/resize` 等 shell-local no-op facade，改成明确 shell action/preference owner；
- editor command 使用 typed command API，不再通过 query DOM + synthetic KeyboardEvent 跨组件调用；
- `styles.ts` 只在 owner 已稳定后按 shell/editor/chat/run/overlay source 拆分，禁止为了行数制造大量碎文件；
- 清理 `el/h`、假 i18n option 等已确认的半重构痕迹，但不顺手引入新 UI framework。

### Phase 5 — Browser gate、完整测试、文档收尾

执行顺序：

1. JSDOM/unit adversarial concurrency suite 全绿；
2. 真实 Chromium hostile-page/security gate；
3. 真实 Chromium focus/IME/shortcut/drag/context-menu/narrow viewport gate；
4. Workbench Run/Chat reload + long-history scaling regression；
5. 完整 `pnpm test`；
6. `git diff --check`，然后同步本文与 Architecture/Runtime 文档中的真实实现状态。

实施状态（2026-09-09）：**已完成。** JSDOM/adversarial Workbench suite 为 **234/234**；真实 Chromium `product_gui` 为 **10/10**，其中 hostile-page security gate 覆盖 credential/private projection、Approval、Recovery，interaction gate 覆盖 page shortcut ownership、Quick Open focus return、IME + streaming refresh、trusted pointer resize、narrow viewport、native context-menu geometry/keyboard/focus return；reload/scaling gate 通过真实 page reload 恢复 active Chat 与 per-Chat draft，并连续创建 30 个真实 source-backed terminal Run，验证 `runHistory(limit=25)` 与 Quick Open 都只投影 25 条历史，terminal Run 不因 reload 自动复活、只能显式 reopen。完整根 `pnpm test` 最终通过（含 repo-contract **105/105**、typecheck、zero-warning lint、Extension/Workbench、Product GUI、dev-cdp **7/7**），`git diff --check` 通过。browser/scaling gate 分别提交为 `7319f9c1` / `cf00bff9`，最终静态门禁修复为 `aa140c00`。

不得用真实 provider 做大量 UI smoke；浏览器 UI、安全、race、Run state machine 都应 deterministic/local。真实 provider 仍按 `ProductDeliverySpec` 只用于最后的长程 Agent 验收。

---

## 十、问题到阶段映射

| Finding | Phase | Done 判定 |
| --- | --- | --- |
| S1-S3 | 0 | secret/private projection 与 HITL authority 均离开 hostile-page-readable/mutable boundary |
| 4-8, 10, 12, 17-18 | 1 | deferred Promise 乱序不再产生 stale write/lost-update/cross-chat pollution |
| 9, 19, Run/Chat scaling | 2 | Formal Run 独立 reopen；Chat summary+seq/delta；heartbeat 不含无界历史 |
| 1-3, 11, 13-16, 20-24 | 3 | focus/draft/presentation/error/pending/lifecycle 与既有产品规范一致 |
| maintainability 1-5 | 4 | mutable lifecycle 有唯一 owner，fake facade/duplicate async path 清除 |
| 轻微/a11y + browser semantics | 5 | 真实 Chromium gate 固化，完整默认 gate 通过 |

---

## 十一、Definition of Done / 停止条件

本阶段完成必须同时满足：

1. S1-S3 均有真实 Chromium security regression，普通网页不能读取/篡改 trusted UI 或用 synthetic event 驱动 privileged command。
2. 本文所有“严重”问题均有 deterministic regression test；不再存在已知 lost-update、cross-workspace/cross-chat stale write、Formal Run reload 假完成。
3. `WorkbenchSnapshot`/Chat/Run contract 不再依赖无界 full-history heartbeat；长 Chat/多 Run 的刷新成本不随历史按当前方式线性重复搬运。
4. Workbench remount 后恢复规范要求的 presentation/text draft；close/archive 不保留无 owner 的大 backing state。
5. `mount.ts` composition root 不再直接拥有 Chat/Script/Resource 的主要 async lifecycle；但**不以文件行数作为验收指标**，也不再新增无实际 owner 的 package/facade。
6. Architecture/Runtime 文档与真实实现一致，尤其是 credential/HITL trust boundary、Escape、browser-reserved keybindings、Formal Run status。
7. 完整 `pnpm test` 与 `git diff --check` 通过；真实浏览器 gate 没有需要“以后再看”的 blocker/P1。

达到以上条件后停止本阶段。不要因为仍能继续拆 CSS、缩短文件、增加动画或扩展 IDE 功能而继续结构调整。

## 十二、提交纪律

- 安全边界、identity/race、Run/Chat contract、presentation、owner cleanup、browser gate 分开提交；不要把大范围格式化混进 correctness commit。
- 每个修复提交必须包含对应 regression test；纯文档/contract commit 可先于实现，但实现完成后要再次校正文档。
- 如果 typed contract 需要同时改 backend + extension adapter + shell，放在同一逻辑提交或连续小提交中保持每个提交可 typecheck；不要留下“backend 已改、frontend 仍按旧 schema”的长时间中间态。
- 只修真实 regression/本文范围。发现新问题可先补到本文并标 priority，不顺手扩大产品功能。
