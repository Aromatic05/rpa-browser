# Browser Automation Workbench UI Specification

Status: Current product contract. 本文定义 rpa-browser 的最终产品界面：**左侧 Browser World + 右侧固定 Automation IDE**。

> 2026-09-02 interaction reset：废弃此前“卡片式侧栏 / Welcome / Script 选择页 / 操作按钮排”的实现方式。产品交互以 VS Code 类 IDE 为参照：document tab 直接进入工作对象，编辑器占满可用空间，运行/诊断是代码级交互而不是表单按钮。

交互与运行语义见 [AgentProductInteraction.md](./AgentProductInteraction.md)，Automation/DSL 资产模型见 [AutomationModel.md](./AutomationModel.md)。

---

## 1. 产品形态

rpa-browser 不采用 Welcome / Home / Task / Library / Model Setup 等产品页面。

浏览器页面本身就是 Automation 的 World；右侧侧栏就是持续存在的工作台。

```text
┌──────────────────────────── Browser World ───────────────────────┬──────────── Automation IDE ───────────────┐
│                                                                 │ Script   Chat   Run   …                  │
│                                                                 ├───────────────────────────────────────────┤
│                                                                 │  ●  1  let page = query page info        │
│                         real webpage                            │     2  output title = page.title           │
│                                                                 │                                           │
│                                                                 │         editor / transcript / run         │
│                                                                 │                                           │
│                                                                 ├───────────────────────────────────────────┤
│                                                                 │ Ask, build, or run…                       │
│                                                                 │ Agent   Build   Run                   ↑   │
└─────────────────────────────────────────────────────────────────┴───────────────────────────────────────────┘
```

产品只有两个永久空间：

1. **Browser World**：左侧真实网页；
2. **Automation Workbench**：右侧固定侧栏。

所有其它能力均在 Workbench 内通过 document tab、Agent composer、inline interaction 或临时 overlay 表达。

### 1.1 核心原则

- 网页始终是主画布，不为 IDE 导航树额外让出空间；
- Workbench 用顶部 document tab 直接切换工作对象，不在 document 内再放“选择对象”的二级页面；
- Automation DSL Source 是可直接编辑的一等公民；
- Agent 与用户围绕当前 Page / Script / Run / Resource 工作；
- Run 是运行实例视图，不是聊天消息流；
- Tool Call 可以显示，但默认折叠且脱敏；raw selector/credential/transport detail 只属于 Developer Mode；
- 没有 Welcome / Setup page，也没有要求用户先理解 Workspace/Task/Library 才能开始工作；
- 默认 UI 使用英文。其它语言只有在能够完整覆盖整个 IDE 时才启用，禁止中英文混排。

### 1.2 New Tab

New Tab 不是产品首页，只是 Browser World 的空白初始状态。左侧只保留一个浏览器式输入：

```text
Search or enter address
```

- Enter URL：当前 tab 直接导航；
- Enter query：调用浏览器默认搜索引擎，不硬编码搜索服务；
- Workbench 默认已展开并可立即使用；
- 模型未配置时，不跳转独立 Setup page。第一次使用 Agent/Build 时在 Workbench 内打开 `Settings` document；
- `?rpaModelSettings=1` 这类“设置专用 New Tab”不再是产品路径。

---

## 2. Workbench Shell

### 2.1 Geometry

- 固定于页面右侧；
- full viewport height；
- overlay 网页，不修改站点自身 DOM layout；
- 默认宽度：520px；
- 最小宽度：360px；
- 最大宽度：820px；
- 左边缘可拖动调整宽度；
- 宽度按浏览器 profile/workspace 持久化；
- collapse 后变成右侧窄 launcher；
- 展开后恢复最近宽度和 tab。

用户显式进入高密度 Script 编辑时，可以拖宽 Workbench。产品不自动抢占网页宽度。

### 2.2 Shell 分区

Workbench 是平面 IDE，不使用 card/container 逐层包裹 document。永久结构只有三层：

```text
┌──────────────────────────────────────────┐
│ Document Tabs                            │
├──────────────────────────────────────────┤
│                                          │
│ Active Document                          │
│                                          │
├──────────────────────────────────────────┤
│ Composer + Agent / Build / Run           │
└──────────────────────────────────────────┘
```

Document 自然铺满整个主体，不允许出现“一个大面板里面再套一个圆角卡片”的层级。分区只用背景层级、1px separator 和 hover/selection highlight 表达。

**不设置永久 Status Bar。** `Untitled / valid / Ln / Col / revision / connection` 这类信息不得因为“IDE 看起来应该有状态栏”就常驻挤占高度：

- document identity 由 tab 表达；
- dirty 用 tab 上的小圆点表达；
- diagnostics 由 gutter / underline / Problems panel 表达；
- Run 状态由 Run tab glyph / editor decoration 表达；
- connection / model / revision 等低频信息进入 Settings、Quick Pick、tooltip 或 command surface；
- 光标行列不作为本产品的关键业务信息，不常驻显示。

不增加永久二级导航。资源导航采用 VS Code `Quick Open`：

- `Ctrl/Cmd+P`：打开 Automation / Procedure / Recovery / Page Knowledge / Run；
- `Ctrl/Cmd+Shift+P`：Command Palette；
- Script tab 本身绝不显示 Automation selector/list。

### 2.3 Header / chrome

Workbench chrome 只包含：

- document tabs；
- tab overflow；
- Quick Open；
- collapse；
- Settings / Commands 进入专门的 overlay panel，不使用塞满低频动作的 `⋯` 菜单作为主要入口。

主 chrome **symbol-first**：高频动作优先使用统一 icon glyph，文字只用于 tab identity、tooltip 和 overlay 中的完整命令名。禁止在 420px 宽度里排列 `Run / Pause / Step Into / Step Out / Restart / Stop` 文字按钮。

图标统一使用 VS Code Codicons 或同风格 SVG，不使用字体 emoji。Run/Debug 至少采用：

- `debug-start`：Run / Continue；
- `debug-pause`：Pause；
- `debug-step-over`：Step Over；
- `debug-step-into`：Step Into；
- `debug-step-out`：Step Out；
- `debug-restart`：Restart；
- `debug-stop`：Stop；
- `settings-gear`：Settings。

每个 icon 必须有 hover tooltip 和 accessible label，视觉上只显示 symbol。

### 2.4 Global overlay panels

窄侧栏中“显示不下”不是删除能力的理由，而是切换展示层级的理由。复杂低频内容使用 **Browser viewport 级 global overlay**，不受 Workbench 宽度约束，也不永久占用布局宽度。

Global overlay 与 Workbench 是不同交互层：

```text
Browser World + Workbench   <- persistent context
Global Overlay              <- transient focused task
```

打开 overlay 时保留底下 Browser World / editor / transcript 的位置与状态；关闭后恢复原 focus、selection、scroll anchor。overlay 不应导致 Workbench 重排或 document remount。

#### Quick Open / Command Palette

参照 VS Code Quick Pick：

```text
┌──────────────────────────────────────┐
│  > Search commands or resources     │
├──────────────────────────────────────┤
│  ◇  Open Automation…          ⌘P    │
│  ▶  Run Current                F5   │
│  ⚙  Settings                        │
│  ⌁  Procedure: LoginSupplier        │
└──────────────────────────────────────┘
```

- portal 到整个 Browser viewport，在窗口上部居中；
- 推荐宽度 `min(760px, calc(100vw - 64px))`，不受 Workbench 宽度限制；
- 结果较多时纵向扩展，但最大高度不超过 viewport 的约 70%；
- keyboard-first，支持 fuzzy search、上下选择、Enter 执行、Escape 关闭；
- 每行 `symbol + primary text + optional shortcut/meta`；
- 资源、命令、历史 Run 可以共用 Quick Pick renderer，但数据源分组。
- 打开后输入框立即获得 focus；关闭后 focus 精确返回触发前的 editor/composer/tool-call disclosure；
- 当前选择使用完整行 highlight，不依赖细小 border；鼠标 hover 与键盘 selection 使用同一视觉状态。

#### Settings panel

ordinary Workbench Settings 不是窄小弹窗，而是 Browser viewport 级大面板；**credential entry 是例外**，必须跳转 extension-owned trusted Settings surface：

```text
┌──────────────────────────────────────┐
│  ⚙ Settings                         │
│  Search settings…                   │
├──────────────────────────────────────┤
│  Model                              │
│  Model ID        deepseek-…         │
│  Base URL        https://…          │
│  Credential      Configured  [Open] │
│                                      │
│  Browser                            │
│  ...                                │
└──────────────────────────────────────┘
```

- 推荐占 viewport 的 70%-85% 宽高；宽屏时可形成分类/内容双栏；
- 打开时不改变 Workbench 宽度，也不销毁当前 document；
- section 可折叠；
- 设置项有搜索；
- Save-on-change 或明确的 inline apply state，不做页面底部大按钮；
- 关闭后恢复之前 document、selection、scroll 与 composer draft。
- ordinary `<all_urls>` content Settings 不创建 API Key/password input，也不持有 credential value；`Open` 进入 `chrome-extension://` trusted Model Settings。credential 保存后这里只显示 configured/missing。

#### Global overlay interaction rules

- `Escape` 只关闭最上层 overlay，不连带关闭 Workbench；
- 点击 backdrop 可关闭 Quick Pick 等轻量 overlay；Settings/Diff 等存在未提交编辑时不得 backdrop-dismiss；
- overlay 出现/消失采用 80-140ms 的 opacity + subtle translate，禁止大幅缩放动画；
- backdrop 只做低强度暗化，仍能辨认 Browser World，以保持空间上下文；
- overlay 自身可 resize 的场景才显示 resize affordance，不默认做可拖浮窗；
- 多 overlay 不层层叠加：新高优先级 overlay 替换/暂存旧 overlay，关闭后恢复旧层。

### 2.5 Visual system

Workbench 视觉基线参考 VS Code Dark+，但不逐像素复刻。目标是低对比 chrome、高对比 focus、长期使用不疲劳。

#### Dark surface

推荐基础 token：

```text
editor/background      #1e1e1e
chrome/background      #181818 / #1f1f1f
hover                  #2a2d2e
selection              #04395e / VS Code-like blue selection
active accent          #007acc / #0e639c
border                 #2b2b2b
primary text           #cccccc
secondary text         #9d9d9d
error                  #f14c4c
warning                #cca700
success/run            #89d185
```

- 大面积背景不要纯黑；
- 不使用白色卡片、阴影卡片、渐变营销色；
- border 只用于分区，默认 1px、低对比；
- active/focus 依靠 background/foreground/accent，而不是加粗边框堆叠；
- scrollbar 使用窄、半透明、hover 才增强的 IDE 风格。

#### Typography

整个 Workbench 使用等宽字体，而不是只有 Source Editor 使用等宽字体。首选 **Nerd Font Mono**：

```css
font-family:
  "JetBrainsMono Nerd Font Mono",
  "CaskaydiaCove Nerd Font Mono",
  "FiraCode Nerd Font Mono",
  "JetBrains Mono",
  "Cascadia Mono",
  monospace;
```

- 默认字号建议 12.5-13.5px；Editor 可由用户设置独立字号；
- line-height 约 1.45-1.55，保证窄侧栏的垂直密度和可读性；
- tab/toolbar 不用粗体制造层级，主要依靠前景色和 selection；
- Nerd Font 用于一致的字符度量与用户环境兼容，**功能 icon 仍优先 Codicon/SVG**，避免某个 Nerd Font 缺字导致关键操作不可辨认。

### 2.6 Focus / pointer / keyboard model

这是 Workbench 的交互底座，不允许各 document 自己发明一套。

#### Focus

- 任意时刻只有一个明确 keyboard focus owner；
- streaming Chat、Run event、diagnostic update 不得抢 focus；
- 切 tab 后恢复该 document 上次 cursor/selection/scroll；
- overlay 关闭后恢复触发前 focus；
- mouse click editor 后，keyboard shortcut 自动作用于 editor context；composer 获焦时字符输入绝不能被全局快捷键截走。

#### Hover

- icon hover 立即提供视觉 highlight；tooltip 延迟约 400-600ms，避免扫过 toolbar 时到处闪；
- gutter 的 Run/Breakpoint affordance 只在对应行 hover/current line 时增强，不让整列长期充满图标；
- tool call、tab、quick-pick item 的 hover 区域使用整行 hit target，不要求精准点 glyph。

#### Keyboard

尽量沿用成熟 IDE 肌肉记忆，但必须先服从 browser host 能力：

```text
Ctrl/Cmd+P        Quick Open
Ctrl/Cmd+Shift+P  Command Palette
F5                Run / Continue
F9                Toggle Breakpoint
F10               Step Over
F11               Step Into
Shift+F11         Step Out
Shift+F5          Stop
Escape            close top transient surface
```

MRU document switch / Close document 仍是 command registry 中的一等命令，但 Chromium 保留的 `Ctrl/Cmd+Tab`、`Ctrl/Cmd+W` 不作为 content Workbench 默认绑定。Settings 录制必须检测已知 browser-reserved binding；没有经过真实 Chromium gate 的组合宁可暂时无默认，也不能展示一个浏览器先截获的假快捷键。平台冲突时允许重新映射，但默认含义不要自创。

#### Pointer targets

- toolbar icon 的视觉 glyph 可以 16px，但 hit target 至少约 28x28px；
- tab close、disclosure、breakpoint 不应要求亚像素精确点击；
- resize handle 视觉可细，但 pointer hit zone 应更宽；
- 所有 drag/resize 都必须有 cursor change 和 active feedback。

### 2.7 Density rule：symbol-first，不是 symbol-only

设计目标不是“把文字删掉”，而是让**高频动作占像素，低频解释占层级**：

- 高频、标准、可被肌肉记忆识别的动作使用 symbol：Run / Pause / Continue / Step / Stop / Settings / Search；
- document identity 保留短文字：`Script`、`Chat`、Automation/Procedure 名称；
- Composer mode 保留 `Agent / Build / Run`，因为三者是语义模式而不是普通命令，仅用三个抽象 icon 会增加识别成本；
- Quick Pick / Settings / tooltip 可以使用完整文字，因为它们是**临时信息面板**，不会永久消耗编辑空间；
- icon 不可自造含义：优先采用 Codicon 等已有 IDE 视觉语言。

因此本产品遵循：

```text
permanent chrome   -> symbol-heavy
document identity -> short text
temporary panel   -> information-rich
details           -> progressive disclosure
```

不能以“侧栏太窄”为由直接删掉能力，也不能把所有能力同时常驻导致 editor 被挤压。

### 2.8 Resize / collapse / persistence

- Workbench resize 时只改变自身宽度，不触发 active document 重建；persistent CodeMirror SourceEditor 使用 layout/reflow，cursor/selection 保持；
- resize 过程中关闭重型动画和 tooltip，鼠标释放后再做最终 layout；
- 左边缘 resize hit zone 约 6-10px，视觉 separator 仍可保持 1px；
- 双击 resize edge 恢复用户默认宽度；
- collapse 是“隐藏视图”而不是“卸载应用”：Chat stream、Run、draft、selection 都继续存在；
- 再展开必须恢复原 tab、原 scroll、原 editor cursor；
- launcher 只显示一个低噪声 IDE glyph；有 HITL / paused breakpoint 等确实需要用户注意时才出现 badge/state accent；
- width、active tab、tab order、pinned docs、composer mode、draft 都应持久化；临时 hover/overlay 不持久化。

### 2.9 Notifications / errors

不使用网页式 toast 洪水。反馈分三类：

1. **local inline**：输入错误、diagnostic、tool failure，放在发生位置；
2. **document state**：Run failed、Resource conflict，留在对应 tab/document；
3. **global notification**：服务断线、凭据失效等跨 document 事件，才使用右下/顶部 compact notification。

规则：

- 成功动作默认不弹 toast；视觉状态变化已经足够；
- error notification 必须给明确 next action，例如 `Open Settings` / `Retry`，而不是只有 `Something went wrong`；
- 相同断线错误聚合为一个 notification，不每次 heartbeat 都新增；
- transient notification 不抢 keyboard focus；
- 用户 dismiss 的 notification 在条件未变化前不重复弹出；
- destructive action 使用 inline confirmation 或 command confirmation，不使用浏览器原生 `confirm()`。

### 2.10 Context menu

右键菜单用于低频、对象相关命令，不把这些命令全部常驻到 toolbar：

- Tab：Close / Close Others / Pin / Copy Name；
- Editor symbol：Run / Debug / Go to Definition / Find References / Rename；
- Breakpoint：Enable / Disable / Edit Condition / Remove；
- Tool Call：Copy / Copy Result / Open Details；
- Resource：Open / Rename / Find References / Teach / Annotate（按类型提供）。

context menu 是 viewport 级 portal，靠近 pointer 但必须自动避开 viewport 边缘；Escape/click-outside 关闭并恢复 focus。

### 2.11 Browser World interaction boundary

Workbench 与 Browser World 同处一个 viewport，必须明确 pointer ownership：

- Workbench 展开时只拦截自身矩形范围内 pointer；网页其余部分保持完全正常；
- Global overlay 的 backdrop 才临时接管整个 viewport；
- Entity highlight 四角装饰 `pointer-events: none`，绝不能挡网页点击；
- Teach / Annotate 需要接管网页 pointer 时，进入明确 authoring state，并用 cursor/overlay 提示当前点击会被工具捕获；
- Escape 优先退出当前 authoring/overlay capture；没有 transient owner 时保持当前 Workbench 展开状态，collapse 只由明确 command/button 触发；
- overlay 关闭后网页 hover/focus 不应留下透明遮罩或 stale pointer capture。

安全上必须把 Browser World 视为 potentially hostile：ordinary page-side Workbench 是 low-authority surface，不输入 secret；privileged command 需要 trusted-user authority gate；Approval/irreversible Recovery 的最终授权文本与确认控件必须位于 page JS 无法读取/改写的 trusted rendering surface。Shadow DOM 的样式封装不等于 credential/HITL 安全边界。

### 2.12 Motion / accessibility

- 所有主要状态变化在 80-160ms 内完成，避免 SaaS 式长动画；
- 遵守 `prefers-reduced-motion`，debug/current-line 等状态不依赖动画才能辨认；
- focus ring 必须可见，不能因为暗色主题完全去掉 outline；
- icon-only control 都有 `aria-label` 和 tooltip；
- error/warning/success 不只靠颜色，也使用 glyph/underline pattern；
- Quick Pick、tabs、Tool Call disclosure、debug toolbar 都可完整键盘操作；
- 最小对比度按常规 IDE 可读性执行，secondary text 不能灰到不可读。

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
[</> Script] [◌ Chat] [▶ Run] [ƒ LoginSupplier] [◇ Orders]
```

tab 采用 `symbol + short identity`；空间不足时优先缩短/省略 secondary text，而不是新增第二行或压缩 document body。inactive tab 可在极窄宽度退化为 icon + tooltip，active tab 保留 identity。

### 3.1 Tab 类型

#### Script

当前 Automation 的 canonical DSL Source。

- 默认固定在左侧第一项；
- 一个 Workbench 同时有一个 active Automation；
- 切换 Automation 时 Script tab 切换其 document identity；
- 未打开 Automation 时仍然是**真实空 editor buffer**：标题为 `Untitled`，直接可输入；
- `Untitled` 只出现在 tab identity / Quick Open 中，不在 editor 底部重复显示；
- 不显示 `Open an automation`、`New draft`、Automation card/list 等中间界面；
- 切换 Automation 使用 Quick Open 或 symbol navigation。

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
- 支持关闭、固定、拖拽重排、最近访问顺序；
- 关闭有 unsaved source 的 tab 必须先保存/丢弃；
- active Run tab 关闭只关闭视图，不停止 runtime；
- resource 可以通过 symbol Ctrl/Cmd+Click、Go to Definition、Agent link 或 `+` 打开；
- `Ctrl/Cmd+P` 或等价 command palette 用于快速打开 Automation/resource/run，不另建 Library 页面。

#### Tab microinteraction

- active tab 用 background + foreground 高亮，不靠粗边框；
- inactive tab 的 close glyph 默认隐藏；hover 当前 tab 时出现；dirty 时同一位置显示 dirty dot，hover 后切换为 close glyph；
- middle click 关闭 tab；`Ctrl/Cmd+W` 关闭当前可关闭 document；
- Script / Chat 核心 tab 不消失，只切换其 document identity；
- 拖拽 tab 时显示 insertion indicator，不移动整个 Workbench；
- 超出宽度时 active tab 始终保持可见，其余 tab 水平滚动/进入 overflow，绝不自动换成两行；
- 鼠标滚轮停留在 tab strip 时转换为横向滚动；
- 切换 tab 必须恢复该 document 上次 editor cursor、Chat scroll、Run selection、Resource expanded state。

---

## 4. Composer

Composer 固定在 Workbench 底部，**不属于 Chat tab**。

因此用户正在看 Script、Run 或 Resource 时仍可直接给 Agent 指令。

```text
┌──────────────────────────────────┐
│ Ask, build, or run…             │
│                                  │
│ Agent   Build   Run         [↑] │
└──────────────────────────────────┘
```

### 4.1 Interaction mode

Mode 是稳定的三段 segmented control，不是下拉菜单：

- **Agent**：Ask + Act，主要上下文是当前 Browser World；
- **Build**：创建/修改当前 Script/Procedure/Recovery source；
- **Run**：启动/控制当前 Script 的运行；输入文本解释为本次 Run input/context，而不是重新规划一个 Agent task。

Mode 与 document tab 正交：切 mode 不强制切 tab。

### 4.2 默认模式

- 普通网页进入 Workbench：默认 `Agent`；
- UI 不根据 tab 静默切 mode；
- 保持用户最后明确选择的 mode。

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
- 当前 Workbench Chat 在同一 Chat 有 active turn 时禁止第二个 `chatAppendUser`；SessionManager 已有 Pi `steer/followUp` primitive，但 Composer 尚未把它们产品化成明确的 in-flight amendment，因此此时 Send 保持 disabled/受控而 Composer 本身仍可见；
- Run 占有 workspace mutation ownership 时，用户仍可 Ask 当前 Run，但新的 Agent/Build mutation 必须等待、暂停或停止 Run；
- HITL resolution 具有比普通 composer 更明确的当前执行边界。

### 4.5 Composer interaction details

- Composer 在任何 document 下位置稳定，切 tab 不清空 draft；
- `Enter` 发送，`Shift+Enter` 换行；IME composition 期间 Enter 不发送；
- Agent / Build / Run 切 mode 不清空输入、不移动 focus、不重排 Composer；
- mode 只改变 placeholder、context tokens 和提交语义；
- textarea 自动增高到有限最大高度，超过后内部滚动，禁止无限向上侵占 editor；
- 发送后清空当前 draft，但本地保留用户输入 history；空输入时 `ArrowUp` 可恢复上一条；
- context 使用 compact token，例如 `@OrdersPage` / `#LoginSupplier`，不显示 URL、opaque id、selector；
- paste 大段文本/文件时形成 attachment token，不直接把 Composer 撑满半个 Workbench；
- pending/running 时同一 action slot 只切换为语义相关 control（Stop/Cancel 等），位置不跳动；
- disabled 状态仍允许 selection/copy，并通过 tooltip 解释为什么暂不可发送。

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

Script tab 是真正的代码编辑器，视觉和交互直接参照 VS Code/Monaco，而不是 textarea + action buttons。

### 6.1 Editor chrome

编辑区从 tab strip 下方一直铺到 Composer 上方：

```text
     1  let page = query page info
●    2  let title = page.title
     3  output title = title
       ~~~~~~~~~~~~~~~~~~~~  diagnostic underline
```

必须支持：

- syntax highlight；
- line number；
- glyph margin；
- click gutter breakpoint：可执行行显示红点；
- current execution line highlight + current instruction arrow；
- folding；
- selection / multi-cursor / undo / redo；
- inline diagnostics + hover message；
- Agent/Build patch 直接作用于 editor model；
- Run/debug state 直接回投到 editor decoration。

Editor 不显示永久 `Untitled  ● valid  Ln 3, Col 12` 信息行。有效状态应尽量“无声”：没有 diagnostics 就是 valid；有问题才通过 underline/gutter/Problems panel 出现。

### 6.2 Run / Debug glyph

可执行 symbol 使用 editor glyph / CodeLens icon，而不是底部文字按钮：

```text
▶  ◉
procedure LoginSupplier(vendor) {
    ...
}
```

`▶` = Run，debug icon = Debug；默认以 icon 呈现，hover 才显示文字 tooltip。至少在 Automation root、Procedure/Recovery root、可独立调试 entry 提供。

- `Run` 使用当前 editor buffer；
- `Debug` 同样冻结当前 buffer，但启用 breakpoint/pause semantics；
- 点击后 Run tab 在后台创建/更新，Script 保持可见，除非用户显式切换。

Debug active 时显示一个**浮动紧凑 icon toolbar**，覆盖 editor 顶部空白区而不是永久占一行：

```text
             ▶   ⏸   ↷   ↓   ↑   ↻   ■
```

实际实现使用对应 Codicon，不直接使用这些 Unicode。toolbar 只在 debug session 存在时出现；不可用动作 disabled/hidden，由 runtime capability 决定。

#### Debug control state machine

Toolbar 的位置和 icon 顺序稳定，只改变 enabled / disabled / visibility：

```text
running -> Pause | Stop
paused  -> Continue | Step Over | Step Into | Step Out | Restart | Stop
ending  -> disable completed controls; Stop only if runtime remains cancellable
ended   -> toolbar fades out
```

- Pause 后 current instruction 必须落到明确 source line；
- Step action 点击后立即 disabled，直到 runtime 返回新的 pause state，防止连续误触；
- breakpoint 命中时 breakpoint glyph 与 current-instruction glyph 必须同时辨认，不能互相覆盖；
- disabled / conditional breakpoint 用 glyph state 区分，不增加永久文字；
- runtime 无法映射 source line 时不伪造 current line，改由 Run document 显示真实 runtime location。

### 6.3 移除 action-button workflow

主编辑器中禁止出现：

- `Save`
- `Validate`
- `Reload`
- `Test Run`

替代语义：

- **Validate**：editor model 变化后 debounce 编译，diagnostics 自动更新；
- **Save**：编辑自动持久化 durable draft；`Ctrl/Cmd+S` 只用于显式创建/标记稳定 revision，不需要按钮；
- **Reload**：由 undo/history/revision picker 处理，不做常驻按钮；
- **Test Run**：由 CodeLens `Run / Debug` 或底部 `Run` mode 触发；
- 每次 Run 自动冻结当前 Source 为不可变 run revision，因此不要求用户先 Save 才能运行，同时保留可复现性。

### 6.4 Untitled / Automation identity

- Script 永远有 editor model；未命名时标题显示 `Untitled`；
- 第一次编辑/Build 立即形成 durable draft；
- 不弹“请输入名字才能继续”；
- 需要稳定 Automation identity 的时机（例如 pin revision / export / rename）使用 inline rename / `F2`；
- Automation 切换通过 Quick Open，不清空 editor 再显示选择页。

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

### 6.5 不把 AST 做成 JSON viewer

Tree-sitter 的作用是提供编辑和语义基础设施，而不是展示：

```text
{"type":"for_statement","children":[...]}
```

普通用户看到的仍是 DSL Source。

结构视图如需要，应是 source-aware outline/folding/navigation，不是 JSON dump。

### 6.6 Agent patch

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

Chat 是 Agent / Build / Run 共用的连续 transcript。消息和 Tool Call 自然流式排列，不使用一条内容一个大卡片。

允许的普通 block：

1. `UserMessage`
2. `AssistantMessage`
3. `ToolCall`
4. `BrowserAction`
5. `ProgramChange`
6. `Interaction`
7. `Artifact`
8. `SystemNotice`

### 10.1 Tool Call

Tool Call **允许且应该显示**，但默认折叠并经过语义化/脱敏。

Collapsed 采用 disclosure symbol + tool glyph + semantic summary + state glyph：

```text
›  ◇ browser.click   Submit order                       ✓
```

Expanded：

```text
⌄  ◇ browser.click   Submit order                       ✓
  target    Submit order
  page      Checkout
  result    Clicked successfully
```

规则：

- 默认 collapse；
- 一行能看出 tool + semantic target + state；
- 展开后显示脱敏后的 args/result；
- 大结果按需 `Show more`，不直接塞 JSON dump；
- selector、node id、credential、opaque token 不在普通模式出现；
- Developer Mode 可展开 raw transport/tool diagnostics；
- 连续 observation/read tools 可以合并为低噪声 group，但不能伪装成 Assistant text。

#### Tool Call interaction

- disclosure 的 hit target 覆盖整行，不要求精准点击箭头；
- 展开/收起保持 transcript scroll anchor，不让当前阅读位置突然跳动；
- running tool 原位置显示轻量 spinner；完成后原位置切 success/error glyph，不新增状态行；
- tool failure 默认展开到能看到错误摘要，但仍不展开 raw payload；
- grouped tools 展开后按发生顺序显示子项，收起恢复一行摘要；
- `Copy` 默认复制 sanitized 内容；raw copy 只属于 Developer Mode；
- keyboard focus 到达 tool row 后，`Enter/Space` toggle，左右方向键 collapse/expand。

### 10.2 Streaming Assistant Message

一个 Assistant Message 在 DOM 中持续增长：

```text
Agent
我先确认当前订单，然后修改自动化里的提交条件……▌
```

text delta 不产生多个 timeline rows。

Chat 自动滚动必须尊重阅读意图：

- 用户位于 transcript 底部附近时 streaming 自动跟随；
- 一旦用户向上滚动，立即停止自动跟随，不得被新 token 拉回底部；
- 此时底部出现 compact `↓ New activity` affordance，点击才返回底部；
- stream 完成不改变用户 scroll position；
- 切回 Chat 恢复离开前位置，而不是无条件跳到底部。

### 10.3 ProgramChange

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

Observation 默认以**折叠 Tool Call / grouped inspection** 表达，而不是完全静默，也不是逐 primitive 刷屏：

- snapshot；
- query/internal lookup；
- get_page_info；
- list_tabs；
- DOM/a11y inspection；
- target resolve；
- candidate retry；
- automatic verification reads。

例如上述多个 read/inspect operation 可以显示成：

```text
›  ◉ Inspected current page · 5
```

展开后看到脱敏后的子 tool；Developer Mode 才允许 raw transport details。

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
- `Esc`：只关闭最上层临时 overlay/popover/authoring capture，不裸键 collapse Workbench，也绝不 Stop Run/Agent；collapse 使用明确 command/button。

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

## 25. 当前实现状态

本规范早期列出的主要 Workbench 迁移项现在已有实现：

- 固定 right-docked Workbench，Script/Chat pinned documents；
- persistent CodeMirror Script editor；
- Tree-sitter language service、definition/references/rename/folding/completion/breadcrumb；
- persistent multi-turn Chat、branch/Edit/Regenerate、Thinking/Tool Call/Tool Output FSM；
- semantic BrowserAction 与四角 Entity highlight/reveal；
- Build proposal + source CAS + diagnostics；
- Procedure/Recovery/Page Knowledge Resource documents；
- Teach/Annotate 作为 authoring operation；
- service-backed AutomationRun、Program tree/current node/iteration/HITL/debug controls；
- Quick Open/Settings/keybindings/global overlay；
- Welcome/Home/Library/Result 不再作为普通 Workbench page router。

当前 UI/产品层剩余工作主要是：

1. Workbench-native Run 的跨 backend restart durability/history；
2. dirty Program/Resource draft 的跨进程 durability policy；
3. retained transaction/effect journal 的完整 Developer debugger document；
4. 更深的 Tree-sitter structural edit/refactor；
5. active Chat turn 的 steer/followUp amendment Composer UX；
6. 在依赖单向化后继续拆 `app/extension` 的 content/product ownership。

---

## 26. 后续实施顺序

1. **Run/history durability**：保存并恢复真实 AutomationRun event/provenance，而不是借 legacy Task history 冒充。
2. **Draft/restart semantics**：定义 dirty Script/Resource 与 open document 的明确 reload contract。
3. **Transaction debugger document**：Program node + WorldView + journal + savepoint/rollback/rewind 联动。
4. **Structural editing**：基于现有 Tree-sitter snapshot 做 syntax-node patch/refactor。
5. **Active-turn amendment**：把 SessionManager `steer/followUp` 显式接到 Workbench Composer，而不是允许并发新 turn。
6. **Extension package cleanup**：先消除 content/product 循环，再整体抽 package。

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
