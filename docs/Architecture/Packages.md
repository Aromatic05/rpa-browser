# Package 架构

## 目标

仓库采用 `app/` 与 `packages/` 并列的 workspace 结构：

- `app/*` 是最终 composition root / deployment artifact，可以组合多个 package。
- `packages/*` 是有明确 owner 的可复用模块，只能依赖 DAG 中更低层 package。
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
├── shared/
├── platform/
├── script/
├── browser/
├── snapshot/
├── semantics/
├── executor/
├── workspace/
├── control/
└── harness/
```

所有 package 目录名与 `@rpa/<name>` 均为单个小写单词。

## Package ownership

| Package | 当前 owner | 直接依赖 |
| --- | --- | --- |
| `@rpa/shared` | Action / Control wire contract | 无 |
| `@rpa/platform` | config、logging、security、storage | 无 |
| `@rpa/script` | Automation syntax/AST、query、compute、effect semantics | 无 |
| `@rpa/browser` | BrowserContext、CDP、profile、PageRegistry/reload primitive | `platform` |
| `@rpa/snapshot` | canonical observation、relation/locator indexes、component facts | 无 |
| `@rpa/semantics` | semantic binding、Entity Rules query/control | `snapshot` |
| `@rpa/executor` | Step/Runner、DSL runtime、recording、workflow、MCP、browser execution | `browser`, `platform`, `script`, `semantics`, `shared`, `snapshot` |
| `@rpa/workspace` | 单 Workspace aggregate、tabs、router；显式持有 executor | `executor`, `platform`, `shared` |
| `@rpa/control` | WorkspaceRegistry、global lifecycle、Action dispatch/projection、Control RPC | `platform`, `shared`, `workspace` |
| `@rpa/harness` | Agent loop/model/session/debug/workbench orchestration | `executor`, `platform`, `script`, `semantics`, `shared`, `snapshot`, `workspace` |

`app/agent` 是最终后端 domain composition root；`app/launcher` 是外层 process supervisor；`app/extension` 直接消费 `@rpa/shared/action` 与必要的跨端 semantic contract。

## Package 详细文档

本文件只定义跨 package ownership/DAG。各 package 内部结构由下列文档负责：

- `docs/Architecture/Packages/Shared.md`
- `docs/Architecture/Packages/Platform.md`
- `docs/Architecture/Packages/Control.md`
- `docs/Architecture/Packages/Script.md`
- `docs/Architecture/Packages/Browser.md`
- `docs/Architecture/Packages/Snapshot.md`
- `docs/Architecture/Packages/Semantics.md`
- `docs/Architecture/Packages/Executor.md`
- `docs/Architecture/Packages/Workspace.md`
- `docs/Architecture/Packages/Harness.md`

生产源码覆盖不是靠人工记忆维护：`docs/Development/DocumentationCoverage.md` 把 package/一级 subsystem 映射到文档 owner，repo-contract 会动态检查新增的大模块是否仍未文档化。

## Dependency DAG

`A -> B` 表示 A 依赖 B：

```text
shared
  ^
  ├──────── executor ────────> workspace ────────> control
  │             ^                  ^
  │             │                  │
  └──────────── harness ───────────┘

platform -> browser
snapshot -> semantics

executor -> browser/platform/script/semantics/snapshot/shared
workspace -> executor/platform/shared
control -> workspace/platform/shared
harness -> workspace/executor/platform/script/semantics/snapshot/shared

packages/* -> app/*      禁止
app/* -> packages/*      允许（composition root）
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
@rpa/shared/action     -> packages/shared/src/public/action.ts
@rpa/browser/context   -> packages/browser/src/public/context.ts
@rpa/snapshot/model    -> packages/snapshot/src/public/model.ts
@rpa/semantics/entity  -> packages/semantics/src/public/entity.ts
@rpa/executor/workflow -> packages/executor/src/public/workflow.ts
@rpa/workspace/runtime -> packages/workspace/src/public/runtime.ts
@rpa/control/workspace -> packages/control/src/public/workspace.ts
@rpa/harness/workbench -> packages/harness/src/public/workbench.ts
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

当前仍作为一个应用闭包保留：

```text
app/extension/src/
├── actions/
├── background/
├── content/
├── annotator/
├── product/
├── shared/
└── start/
```

`content` 与 `product` 仍存在应用内双向协作，因此第一阶段不强行拆成 workspace package。后续先在 app 内消除循环，再把稳定目录整体 `mv` 为独立 package。

## 后续拆包规则

`executor` 与 `harness` 是当前最大的过渡性 ownership island，不是终点。

优先候选：

```text
executor/src/workflow   -> future workflow package
executor/src/recording  -> future recording package
executor/src/checkpoint -> future checkpoint package
executor/src/runner     -> future runner/operations package
harness/src/workbench   -> future workbench package
harness/src/service/session -> future session package（依实际依赖图决定）
```

一个目录升级成 package 前必须满足：

1. 它与原 package 之间已经是单向依赖。
2. 所需跨边界符号可以形成小而稳定的 facade。
3. `mv` 后主要修复发生在新 package 内部，而不是要求多个 package 同时改 contract。
4. 新 package 能独立 typecheck/test。
5. 不通过新增 `shared/common/utils` 大桶来消环。

若 A 与 B 的集成逻辑需要同时了解双方，集成代码应上移到更高层 adapter/composition，而不是建立 `A <-> B`。
