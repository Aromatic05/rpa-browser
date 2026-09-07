# 开发指南

## 安装

```bash
pnpm install
pnpm pw:install
```

## 主链路

```bash
pnpm start
pnpm dev
pnpm dev:cdp
pnpm mcp
pnpm mcp:hot
```

- `pnpm start`：正式本地产品运行时，不启用源码 watcher。
- `pnpm dev`：Extension 模式开发运行时。
- `pnpm dev:cdp`：CDP 模式开发运行时。
- `pnpm mcp`：workspace MCP HTTP 服务入口。
- `pnpm mcp:hot`：MCP + runner bundle 热重载。

## 修改代码时先确认 owner

当前架构先按 package ownership 找实现：

```text
platform   config/logging/security/storage
control    Action/MCP/Control contract
script     syntax/query/compute/effect semantics
browser    BrowserContext/CDP/PageRegistry primitive
snapshot   canonical observation + structural model
semantics  Entity Rules / semantic binding contract
executor   DSL runtime / runner / workflow / recording / checkpoint / workspace runtime
harness    Agent loop/continuation/debug/model/interaction
session    durable Agent Session lifecycle/storage
workbench  backend Chat/Program/Resource/Run documents
```

不要从 `app/agent` 新增可复用业务 runtime；不要从某 package 用 relative path 穿入另一 package。详见 `docs/Architecture/Packages.md`。
新增/扩张生产 subsystem 时还必须维护 `docs/Development/DocumentationCoverage.md`：当前 repo-contract 会要求所有 source package，以及一级生产目录达到 400 LOC 的 subsystem，都有明确文档 owner。

## 页面识别与浏览器 fixture

仓库没有独立 `mock/` 应用。页面识别开发使用：

- `app/agent/tests/fixtures/observation-v2/` 浏览器采集 fixture；
- `app/agent/tests/fixtures/form-v2/` Form/Table replay corpus；
- `app/agent/tests/integration/snapshot/` 与 `app/agent/tests/integration/entity_rules/` 的真实浏览器 integration；
- `app/agent/tests/e2e/` 的完整产品路径。

仍被性能测试消费的 Snapshot baseline 位于 `docs/Development/baselines/`；历史 Stage handoff 已归档到 `docs/Archive/SnapshotV2/`。

## 验证

```bash
# 快速架构门禁
pnpm test:repo-contract

# 编译与 lint
pnpm typecheck
pnpm lint

# 子系统
pnpm test:agent:snapshot
pnpm test:agent:entity-rules
pnpm test:extension
pnpm test:dev-cdp

# 完整默认门禁
pnpm test
```

`pnpm test` 当前顺序：repo-contract -> typecheck -> lint -> agent-ci -> extension -> product-gui -> dev-cdp。

## Workflow artifact

Workflow root 优先由 `RPA_WORKFLOW_ROOT` 指定；默认是运行进程 `cwd/.artifacts/workflows`。开发/测试不要手写旧 `steps/` 或 `dsl/` 格式，当前主目录为：

```text
dsls/
recordings/
checkpoints/
entity_rules/
```

详见 `docs/Contract/ArtifactContract.md`。

## 常见排障入口

- package/import/cycle：`docs/Architecture/Packages.md`
- documentation coverage：`docs/Development/DocumentationCoverage.md`
- Snapshot / Entity Rules：`docs/Runtime/Snapshot.md`、`docs/Runtime/EntityRules.md`
- Workflow artifact：`docs/Contract/ArtifactContract.md`、`docs/Runtime/Workflow.md`
- Action routing：`docs/Contract/ActionProtocol.md`
- MCP：`docs/Architecture/MCPIntegration.md`
- Control RPC/Eval：`docs/Contract/ControlRPCProtocol.md`、`docs/Contract/ControlEvalProtocol.md`
