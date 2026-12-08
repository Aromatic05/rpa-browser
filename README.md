# RPA Browser Monorepo

`rpa-browser` 是浏览器自动化 Agent / Automation Workbench 的 monorepo。当前代码按 **application composition root** 与 **reusable packages** 分离：`app/` 只负责可执行应用与浏览器扩展装配，核心能力位于 `packages/`，package 之间保持有向无环依赖。

## 目录

```text
app/
├── agent/        # Node/Playwright 可执行应用、entrypoints、E2E/integration tests
└── extension/    # Chrome MV3 Extension 与 Automation Workbench UI

packages/
├── platform/     # config / logging / security / storage
├── control/      # Action、Control/MCP 协议与 transport contracts
├── script/       # Automation language syntax / query / compute / effects
├── browser/      # BrowserContext、CDP、PageRegistry 等浏览器基础设施
├── snapshot/     # canonical observation、indexes、form/table/control 结构模型
├── semantics/    # Entity Rules、semantic binding 与跨端 annotation contracts
├── executor/     # runner/runtime/workflow/recording/checkpoint 与执行集成
└── harness/      # Agent loop/session/continuation/workbench/model orchestration
```

Package 依赖、public facade 和后续拆包约束见 `docs/Architecture/Packages.md`。
产品快速上手与图文功能演示手册见 [docs/Guide/QuickStart.md](docs/Guide/QuickStart.md)。
当前源码到文档的覆盖关系见 `docs/Development/DocumentationCoverage.md`；新增达到门槛的生产 subsystem 必须同时指定文档 owner。

## 运行模式

- `pnpm start`：正式本地产品运行时；单实例启动 Agent 与主 Chrome MV3 Extension，不启用源码 watcher。
- `pnpm dev`：Extension 模式开发运行时，构建并监听 Extension/runner 变更。
- `pnpm dev:cdp`：CDP 模式开发运行时。
- `pnpm mcp`：启动 workspace-scoped MCP HTTP 服务入口。
- `pnpm mcp:hot`：MCP 与 runner bundle 热重载。

后端 Automation 执行统一收敛到 `@rpa/executor` 的 DSL / Step / runtime 链路；Agent orchestration 位于 `@rpa/harness`，不在 app entrypoint 内实现业务运行时。

## 环境

- Node.js >= 22.19
- pnpm 11

## 安装

```bash
pnpm install
pnpm pw:install
```

## 启动

```bash
# 正式本地产品运行时；缺少构建产物时会先构建一次
pnpm start

# 显式刷新产品构建产物
pnpm build:product

# Extension 模式开发运行时
pnpm dev

# CDP 模式开发运行时
pnpm dev:cdp

# MCP HTTP 服务
pnpm mcp

# MCP HTTP + runner bundle 热重载
pnpm mcp:hot

# 本地 Control RPC 客户端
pnpm control --source "ctx.log('hello')"
```

首次 `pnpm start` 打开的 RPA Browser 新标签页会在模型尚未配置时自动弹出受信任的 Model Settings 面板，支持直接选择常用 OpenAI-compatible 厂商预设（DeepSeek / OpenAI / OpenRouter / SiliconFlow / Alibaba Bailian / Ollama / Custom）并通过 `Test & Save` 当场探测连通性。Provider、Model 和 Base URL 写入本地 `<RPA_DATA_ROOT>/runner_config.json`；API key 单独写入权限为 `0600` 的 `<RPA_DATA_ROOT>/.rpa/secrets/model-api-key`，runner config 和运行日志不保存明文 key。保存后同一 Agent 进程立即生效，无需重启浏览器或运行时。

仓库不再提供独立 `mock/` 应用。框架页面回归由 Playwright E2E 页面、浏览器采集 fixture 和 replay corpus 提供。

## 验证

```bash
# 默认合并门禁：repo contract -> typecheck -> lint -> agent integration
# -> extension -> product GUI -> dev-cdp
pnpm test

# 架构/文档/package 边界
pnpm test:repo-contract

# 单独运行核心套件
pnpm test:agent:snapshot
pnpm test:agent:entity-rules
pnpm test:extension
pnpm test:dev-cdp

# 有头 E2E
pnpm test:agent:headed
```

MCP 可执行入口是 `app/agent/src/entrypoints/mcp.ts`。Snapshot、Entity Rules、Workflow、DSL 与 Checkpoint 的当前运行时边界见 `docs/Runtime/`。
