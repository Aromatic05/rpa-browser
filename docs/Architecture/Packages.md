# Package 架构

## 目标

仓库采用 `app/` 与 `packages/` 并列的 workspace 结构：

- `app/*` 是最终 composition root / deployment artifact，可以组合多个 package。
- `packages/{core,agent,extension}/*` 是有明确 owner 的可复用模块，只能依赖 DAG 中更低层 package。
- package 之间禁止循环依赖、禁止跨 package 相对路径、禁止 deep import `src/`。
- package public API 必须经过 `src/public/<single-word>.ts` 精确导出，不允许 `export *` 把内部实现整体暴露。

这次分包刻意保留进一步拆包能力：现阶段不能安全分离的强连通实现先收在 `executor` / `harness` 内，但内部目录继续保持未来 package candidate 的边界。

## Workspace 结构

```text
app/
├── agent/
├── extension/
└── launcher/

packages/
├── core/
│   ├── shared/
│   ├── script/
│   ├── snapshot/
│   └── workflow/
├── agent/
│   ├── executor/
│   ├── runner/
│   ├── annotator/
│   ├── recording/
│   ├── mcp/
│   ├── workspace/
│   ├── control/
│   ├── harness/
│   └── service/
└── extension/
    └── workbench/
```

物理目录使用 domain 单词，不把部署侧写进 domain 名；package identity 按 namespace 统一映射：

```text
packages/core/<domain>      -> @rpa/<domain>
packages/agent/<domain>     -> @rpa/<domain>
packages/extension/<domain> -> @rpa/ex-<domain>
```

因此 Extension package 无条件使用 `ex-` 前缀，而不是只在与 Agent domain 撞名时临时加前缀。这样未来即使 Agent 与 Extension 同时拥有 `annotator` domain，也会分别使用 `@rpa/annotator` 与 `@rpa/ex-annotator`，无需临时发明新的命名规则。

namespace 也是依赖边界：`core -> core`，`agent -> agent|core`，`extension -> extension|core`；Agent 与 Extension package 之间禁止直接依赖，跨端通信必须通过 core contract/protocol。

## Package ownership

| Package | 当前 owner | 直接依赖 |
| --- | --- | --- |
| `@rpa/shared` | Action/Control/Annotator/Entity contract + config、logging、security、storage primitives | 无 |
| `@rpa/script` | Automation language、QueryPlan、SemanticBindings、Entity Rules control、compute/effect semantics | `snapshot` |
| `@rpa/snapshot` | canonical observation、relation/locator indexes、component facts | 无 |
| `@rpa/workflow` | Automation artifact model/codec、Workflow aggregate、filesystem persistence/CAS/transaction | `script`, `shared` |
| `@rpa/executor` | DSL/Checkpoint/Rules/Snapshot-Session substrate、execution ports/trace | `script`, `shared`, `snapshot`, `workflow` |
| `@rpa/runner` | Step execution、TaskRun、PageSession behavior、Recovery/DSL adapter、plugin | `executor`, `script`, `shared`, `snapshot`, `workflow` |
| `@rpa/annotator` | Page Knowledge authoring controller/materialization adapter | `executor`, `runner`, `script`, `shared`, `snapshot`, `workflow` |
| `@rpa/recording` | Recorder capture/normalization/enrichment、Replay、checkpoint recording | `executor`, `runner`, `script`, `shared`, `snapshot`, `workflow` |
| `@rpa/mcp` | MCP schema/catalog/server、workspace tool runtime/control | `executor`, `runner`, `script`, `shared` |
| `@rpa/workspace` | 单 Workspace aggregate、browser、tabs、router；组合 annotator/executor/runner/recording/mcp | `annotator`, `executor`, `mcp`, `recording`, `runner`, `shared`, `workflow` |
| `@rpa/control` | WorkspaceRegistry、global lifecycle、Action dispatch/projection、Control RPC | `shared`, `workspace` |
| `@rpa/harness` | Agent loop/model/debug/conversation/interaction runtime substrate | `executor`, `mcp`, `runner`, `script`, `shared`, `snapshot`, `workflow` |
| `@rpa/session` | durable Agent Session lifecycle、activity/HITL/continuation coordination 与 storage | `harness` |
| `@rpa/workbench` | backend Chat/Program/Resource/Run/Entity/Facade document runtime | `executor`, `harness`, `runner`, `script`, `session`, `workflow`, `workspace` |
| `@rpa/service` | Product projection、Agent HTTP/control、安全与 Workspace-level composition | `executor`, `harness`, `mcp`, `runner`, `script`, `session`, `shared`, `workbench`, `workflow`, `workspace` |
| `@rpa/ex-workbench` | Extension Workbench frontend contracts/UI/shell/editor/pages | 无 |

`app/agent` 是最终后端 domain composition root；`app/launcher` 是外层 process supervisor；`app/extension` 组合 `@rpa/ex-workbench` 与浏览器 content/background transport。`@rpa/ex-workbench` 不依赖后端 runtime package。

## Package 详细文档

本文件只定义跨 package ownership/DAG。各 package 内部结构由下列文档负责：

- `docs/Architecture/Packages/Shared.md`
- `docs/Architecture/Packages/Control.md`
- `docs/Architecture/Packages/Script.md`
- `docs/Architecture/Packages/Snapshot.md`
- `docs/Architecture/Packages/Workflow.md`
- `docs/Architecture/Packages/Executor.md`
- `docs/Architecture/Packages/Runner.md`
- `docs/Architecture/Packages/Annotator.md`
- `docs/Architecture/Packages/Recording.md`
- `docs/Architecture/Packages/MCP.md`
- `docs/Architecture/Packages/Workspace.md`
- `docs/Architecture/Packages/Harness.md`
- `docs/Architecture/Packages/Session.md`
- `docs/Architecture/Packages/Workbench.md`
- `docs/Architecture/Packages/Service.md`
- `docs/Architecture/Packages/ExWorkbench.md`

生产源码覆盖不是靠人工记忆维护：`docs/Development/DocumentationCoverage.md` 把 package/一级 subsystem 映射到文档 owner，repo-contract 会动态检查新增的大模块是否仍未文档化。

## Dependency DAG

`A -> B` 表示 A 依赖 B：

```text
script -> snapshot
workflow -> script/shared
executor -> script/snapshot/shared/workflow
runner -> executor/script/snapshot/shared/workflow
annotator -> executor/runner/script/snapshot/shared/workflow
recording -> executor/runner/script/snapshot/shared/workflow
mcp -> executor/runner/script/shared
workspace -> annotator/executor/mcp/recording/runner/shared/workflow
control -> workspace/shared
harness -> executor/mcp/runner/script/snapshot/shared/workflow
session -> harness
workbench -> session/harness/executor/runner/script/workflow/workspace
service -> workbench/session/harness/workspace/executor/mcp/runner/script/shared/workflow
ex-workbench -> (none)

core -> core
agent -> agent/core
extension -> extension/core
agent <-> extension                              禁止
packages/{core,agent,extension}/* -> app/*      禁止
app/* -> packages/{core,agent,extension}/*      允许（composition root）
```

最关键的 ownership chain：

```text
control -> WorkspaceRegistry -> Workspace -> executor
```

禁止反向 `executor -> workspace/control`，也禁止 `workspace -> control`。

仓库门禁位于 `scripts/__tests__/package_architecture.test.mjs`，会验证 package 集合、允许依赖、循环、facade 和 deep import。

## Public API 规则

每个 package 的 `package.json#exports` 只能指向 `src/public/*.ts`。例如：

```text
@rpa/shared/action     -> packages/core/shared/src/public/action.ts
@rpa/snapshot/model    -> packages/core/snapshot/src/public/model.ts
@rpa/shared/entity     -> packages/core/shared/src/public/entity.ts
@rpa/script/binding    -> packages/core/script/src/public/binding.ts
@rpa/workflow/artifact  -> packages/core/workflow/src/public/artifact.ts
@rpa/workflow/storage   -> packages/core/workflow/src/public/storage.ts
@rpa/runner/runtime     -> packages/agent/runner/src/public/runtime.ts
@rpa/runner/session     -> packages/agent/runner/src/public/session.ts
@rpa/annotator/runtime  -> packages/agent/annotator/src/public/runtime.ts
@rpa/recording/runtime  -> packages/agent/recording/src/public/runtime.ts
@rpa/mcp/runtime        -> packages/agent/mcp/src/public/runtime.ts
@rpa/mcp/schema         -> packages/agent/mcp/src/public/schema.ts
@rpa/workspace/browser -> packages/agent/workspace/src/public/browser.ts
@rpa/workspace/runtime -> packages/agent/workspace/src/public/runtime.ts
@rpa/control/workspace -> packages/agent/control/src/public/workspace.ts
@rpa/harness/execution -> packages/agent/harness/src/public/execution.ts
@rpa/harness/knowledge -> packages/agent/harness/src/public/knowledge.ts
@rpa/harness/evaluation -> packages/agent/harness/src/public/evaluation.ts
@rpa/workbench/facade -> packages/agent/workbench/src/public/facade.ts
@rpa/workbench/run    -> packages/agent/workbench/src/public/run.ts
@rpa/service/runtime   -> packages/agent/service/src/public/runtime.ts
@rpa/service/workspace -> packages/agent/service/src/public/workspace.ts
@rpa/ex-workbench/shell    -> packages/extension/workbench/src/public/shell.ts
```

硬约束：

1. 不存在 package 根 `.` 大桶 export。
2. export key 必须是单词级 subpath。
3. facade 使用显式 named export；禁止 `export *`。
4. production source 不能 import `@rpa/foo/src/...`。
5. production source 不能用 `../../packages/foo/...` 绕过 facade。
6. `import type` 同样计入依赖关系。
7. 新 runtime dependency 必须声明在实际加载它的 package manifest 中，不能依赖 root/app hoist。

## App boundary

### `app/agent`

只保留应用级内容：

```text
app/agent/
├── src/entrypoints/   # thin agent / mcp / control entrypoints
├── src/host/          # app-only runtime composition / lifecycle
├── scripts/
├── tests/
├── static/
├── debug/
└── tree-sitter-rpa-dsl/
```

`app/agent/src/host` 允许保留必须同时了解多个 package 的应用级 composition/lifecycle glue；可被其他应用独立复用的 domain/runtime 逻辑仍必须下沉到明确 package。

### `app/launcher`

`app/launcher` 只拥有 dev/product supervisor、single-instance lock 与 launcher child-tree cleanup。它不 import domain package，也不接管 Chrome/Workspace/Agent 内部 lifecycle。详见 `docs/Architecture/Launcher.md`。

### `app/extension`

`app/extension` 只保留浏览器应用级 composition：

```text
app/extension/src/
├── actions/
├── background/
├── content/
├── annotator/
├── shared/
├── start/
├── product_ui.ts
└── workbenchPages.ts
```

Workbench 实现已经抽到 `packages/extension/workbench/`。`content` 只负责网页宿主、transport 与 mount bridge；前端 document/UI/editor 逻辑不能重新回流到 app。

## 后续拆包规则

`harness` 仍是最大的过渡性 ownership island；`executor` 已收缩为 Runner 下层 execution substrate。

下一阶段不再按目录大小机械拆包。Harness 剩余候选以真实 owner/依赖图为准，优先审查 `execution/` 与 `debug/` 的职责聚合；只有形成单向 package DAG 时才升级为 package。

一个目录升级成 package 前必须满足：

1. 它与原 package 之间已经是单向依赖。
2. 所需跨边界符号可以形成小而稳定的 facade。
3. `mv` 后主要修复发生在新 package 内部，而不是要求多个 package 同时改 contract。
4. 新 package 能独立 typecheck/test。
5. 不通过新增 `shared/common/utils` 大桶来消环。

若 A 与 B 的集成逻辑需要同时了解双方，集成代码应上移到更高层 adapter/composition，而不是建立 `A <-> B`。
