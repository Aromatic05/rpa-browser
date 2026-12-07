# `@rpa/ex-workbench` Extension Workbench 前端包

## 定位

`@rpa/ex-workbench` 是 Browser Extension 中 Automation Workbench 的前端 ownership package。它拥有 document shell、前端状态机、CodeMirror/Tree-sitter editor adapter、Chat/Run/Resource/Authoring renderer 与 UI primitives，但不拥有 Agent、Workspace、Runner 或浏览器自动化 authority。

当前直接 `@rpa/*` 依赖：无。

它与 backend `@rpa/workbench` 不是同一 package/runtime：

- `@rpa/ex-workbench`：Extension 前端、document renderer、用户交互状态；
- `@rpa/workbench`：Agent 进程内的 Chat/Program/Resource/Run/Entity service 与 facade。

二者通过 Product/Workbench transport contract 协作，不允许 frontend package 直接 deep-import harness，也不允许 harness 反向依赖 frontend。

## Public facade

```text
@rpa/ex-workbench/contracts
@rpa/ex-workbench/i18n
@rpa/ex-workbench/ui
@rpa/ex-workbench/shell
@rpa/ex-workbench/editor
@rpa/ex-workbench/pages
```

所有 facade 都位于 `packages/extension/workbench/src/public/`，使用显式 named export；不存在 package 根大桶 export 或 wildcard facade。

## 一级子系统

```text
contracts/  前端可见 Product/Language contract，仅类型与稳定 DTO
i18n/       独立多语言配置、强类型 en/zh-CN 语言包、chrome.storage 持久化与跨标签同步
ui/         DOM/UI primitives、icon、menu、clipboard、styles
shell/      document state、composer、tabs、keybindings、mount、projection、sanitize
editor/     Browser Tree-sitter language service、Script document renderer
pages/      Chat/Run/Resource/Authoring document renderer 与 tool renderer
public/     六个稳定 package facade
```

依赖方向：

```text
contracts   i18n
    ↘      ↙
       ui
        ↓
      shell
      ├──> editor
      └──> pages
```

Production 只允许 `ui -> contracts/i18n`、`shell -> contracts/i18n/ui`、`editor -> contracts/i18n/ui/shell`、`pages -> contracts/i18n/ui/shell`；`public/` 只做六个 facade 的向内汇总。测试 harness 可以组合 editor/pages，但不形成 production 依赖。整个 `packages/extension/workbench/src` 文件图也必须保持无环。

上述是 package 内部 source DAG，不通过额外 workspace package 来表达。包内模块使用相对 import；只有 `app/extension` 通过 public facade 消费它。

## `contracts`

`contracts/product.ts` 定义 Extension 可以理解的 Product projection：Workspace reservation、Task/Interaction/Library/Teach/Annotate view、CommandPort 等。

`contracts/language.ts` 定义 editor 与 browser language service 共享的 diagnostics、symbols、completion、folding、rename/reference contract。

这些 contract 不包含 Playwright、SessionStore、Runner、Workflow implementation 或 Agent 私有对象。

## `i18n`

`i18n/` 是独立的多语言配置子域（leaf subdomain，不依赖其他子域）：

- `locales/en.ts` 定义全量语义化 `MessageKey`，`locales/zh-CN.ts` 通过 `satisfies Record<MessageKey, string>` 在编译期保证零漏翻；
- `store.ts` 负责 `chrome.storage.local` 持久化（`rpaUiLocale`）、浏览器语言自动检测（`auto`）与跨标签页实时同步；
- 切换语言时仅原地更新持久 View 文案，不重建编辑器或清空草稿。

## `ui`

`ui/` 只提供 presentation primitive：

- DOM element/button/icon helpers；
- reusable status/card/empty-state primitives；
- context menu/clipboard；
- Workbench CSS text。

它可以理解 frontend Product DTO，但不发 Product command，也不持有 document/runtime lifecycle。

## `shell`

`shell/` 是前端核心状态机与 composition substrate：

- `documents.ts`：Script/Chat/Run/Resource document state 与 MRU/pin/reorder/close；
- `workbenchDocuments.ts`：document service 的 frontend typed projection；
- `programDocument.ts`：Script draft/dirty/CAS-facing state；
- `composer.ts` / `chatMachine.ts`：共享 Composer 与 Chat turn FSM；
- `projection.ts` / `sanitize*.ts`：有限产品状态投影与前端防御边界；
- `sourceEditor.ts`：persistent CodeMirror editor；
- `chatController.ts`：Chat selection/full+delta load、mutation/control/send/amend request、scroll/backing lifecycle 的唯一 owner；
- `scriptDocumentController.ts`：Script document/source/request generation、draft hydration、validate/save/reload lifecycle；
- `resourceDocumentController.ts`：Resource map/load/mutation/close generation 与 validate/save/reload/rename lifecycle；
- `presentation.ts` / `keybindings.ts`：durable presentation/keybinding hydration、mutation replay 与 persistence owner；
- `tabs.ts` / `palette.ts`：交互 shell；
- `mount.ts`：Workbench DOM composition root，只协调上述 owner、persistent document views 与跨 owner UI effect，不再直接持有 Chat/Script/Resource 的主要 async lifecycle。

`shell` 不读取 Agent 内部 Session/Debugger 对象；输入必须先成为 frontend contract。

## `editor`

`editor/` 把 Tree-sitter DSL language service 与 Script document renderer 组合到 shell：

- `rpaLanguageService.ts`：diagnostics/symbols/folds/navigation/rename/completion；
- `browserLanguageService.ts`：浏览器环境 WASM loader/cache；
- `script.ts`：Script document view。

语法 grammar/WASM 仍由 `app/agent/tree-sitter-rpa-dsl/` 产出；WorkBench 只消费生成物。

## `pages`

`pages/` 持有 document/overlay renderer：

- Chat + transcript/tool presentation；
- Run + program overview；
- Resource editor；
- Teach/Annotate authoring overlay；
- HITL interaction cards。

它只组合 `contracts/ui/shell/editor` 能力，不拥有后端 service。

## App composition

`app/extension` 是浏览器应用 composition root：

- content script 决定何时 mount/unmount Workbench；
- background/content bridge 提供 Action/transport；
- start/newtab 选择 surface；
- `app/extension/src/product_ui.ts` 保留应用级 compatibility facade；
- `app/extension/src/workbenchPages.ts` 把 `@rpa/ex-workbench/pages`/`editor` 组合为 page factories。

Workbench implementation 已从 Extension 应用内部的旧 Product 目录迁出。

## 关键不变量

1. package 名保持单词级 `workbench`，不再拆成 `workbench-*` 目录包。
2. public surface 只有五个显式 facade。
3. package 内部不 import `@rpa/ex-workbench/*` 绕回自身；内部使用相对依赖。
4. `@rpa/ex-workbench` 不依赖其它 `@rpa/*` package。
5. backend `@rpa/workbench` 不依赖 frontend package；frontend 不 deep-import backend Workbench/Harness。
6. UI 不直接消费 raw Agent/runtime object、selector、tool args 或 credential。
7. persistent editor/composer/document identity 不能因 streaming refresh 被 remount。

## 相关文档

- `docs/Architecture/Packages.md`
- `docs/Architecture/WorkbenchFrontend.md`
- `docs/Architecture/ContentRuntime.md`
- `docs/Architecture/Extension.md`
- `docs/Contract/WorkbenchProtocol.md`
- `docs/Runtime/Workbench.md`
- `docs/Runtime/ProductProjection.md`
