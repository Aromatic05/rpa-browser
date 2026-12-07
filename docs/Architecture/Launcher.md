# Launcher 应用

## 定位

`app/launcher` 是 rpa-browser 的**进程级 supervisor 应用**。它只负责产品/开发进程的启动、单实例与子进程回收，不拥有 Browser、Workspace 或 Agent domain runtime。

入口：

```text
app/launcher/src/dev.ts        development supervisor（默认注入仓库隔离数据目录 .rpa-data/dev）
app/launcher/src/product.ts    product supervisor（默认注入 OS 标准用户数据目录，与离线包一致）
app/launcher/src/data_root.ts  launcher-local OS/dev dataRoot 解析（不依赖 @rpa/*）
app/launcher/src/process.ts    launcher-local process/lock primitives
```

根命令只委托给 launcher：

```text
pnpm dev      -> app/launcher dev
pnpm dev:cdp  -> app/launcher dev:cdp
pnpm start    -> app/launcher start
```

## Process primitive

`process.mjs` 收敛 launcher 自己需要的 OS primitive：

- `acquireInstanceLock`
- `isProcessAlive`
- `spawnManagedProcess`
- descendant process discovery
- process-group/tree signaling
- graceful terminate -> forced kill

它处理 Windows `taskkill` 与 Unix process group 差异，并能在 group leader 已退出后继续清理 descendants。

这不是一个通用的 process package：Chrome executable/profile/CDP ownership 属于 `@rpa/workspace` 的 browser subsystem；Control RPC signal lifecycle 属于 `@rpa/control`；Agent runtime shutdown 属于 `app/agent/src/host`。

## Development supervisor

`dev.mjs` 负责：

1. 获取 `dev-runtime.lock`，拒绝第二个 live supervisor；
2. 构建 Extension 初始产物；
3. 启动 runner bundle watcher；
4. 监视 Extension 输入并串行/去抖 rebuild；
5. 启动 Agent child；
6. Agent 源码变化时重启 child；
7. SIGINT/SIGTERM 时回收完整 child tree 并释放 lock。

`extension` 与 `cdp` 是同一个 supervisor 的 mode，不维护两套启动实现。

## Product supervisor

`product.mjs` 负责：

1. 获取 product runtime lock；
2. 保证构建产物 ready；
3. 启动 product Agent child；
4. 监听 child exit；
5. signal/异常退出时清理 child tree 并释放 lock。

Product supervisor 不做 Workspace/Browser 内部生命周期判断；这些由 Agent Host 与 Workspace 自己负责。

## 与 Agent Host 的边界

```text
Launcher process
    |
    +-- spawn -> app/agent entrypoint
                    |
                    +-- host/runtime.ts
                         -> Control
                         -> Workspace
                         -> Executor
```

Launcher 只知道 child process，不 import `@rpa/*` domain package。

## 与 Browser process 的边界

Browser/Chrome 的具体 ownership 保持在：

```text
packages/agent/workspace/src/browser/cdp.ts
```

那里负责 Chrome executable discovery、profile lock、CDP readiness 与 Chrome process cleanup。不要为了“统一进程管理”把 Chrome policy 搬到 Launcher。

## 验证

```bash
pnpm --filter ./app/launcher test
pnpm test:dev-cdp
```

测试覆盖：

- live owner lock rejection；
- stale owner reclamation；
- descendant process cleanup；
- group leader 先退出后的 cleanup；
- root `dev/dev:cdp/start` 命令 ownership；
- dev supervisor watch contract。
