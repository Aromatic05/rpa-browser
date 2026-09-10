# `@rpa/workbench` Agent Workbench 后端包

## 定位

`@rpa/workbench` 位于 `packages/agent/workbench/`，拥有 Agent 侧 document-centric Workbench runtime：persistent Chat、Program/Resource document、AutomationRun、EntityRef、Build authoring、产品 presentation 与统一 facade。

它不是 Extension UI。前端对应 package 是 `@rpa/ex-workbench`，位于 `packages/extension/workbench/`。两者不直接依赖，通过 Service/Product transport contract 协作。

依赖方向：

```text
service -> workbench -> harness
service -----------> harness

workbench -> executor/script/workflow
```

Harness 不反向依赖 Workbench；Extension Workbench 也不依赖 backend Workbench。

## Public facades

```text
@rpa/workbench/facade
@rpa/workbench/chat
@rpa/workbench/run
@rpa/workbench/entity
@rpa/workbench/resource
```

只暴露跨 package composition 真正需要的能力，不提供 package 根 barrel，也不把内部 Program/presentation/draft implementation 整体导出。

## 一级子域

```text
authoring/      Build authoring adapter
chat/           persistent Chat/event log/branch/storage
entity/         opaque EntityRef register/reveal service
facade/         WorkbenchFacade composition；Session activity -> Chat/Entity relay
presentation/   semantic browser action/value/entity projection
program/        Script Program document/CAS/draft service
resource/       Procedure/Recovery/Page Knowledge resource service
run/            AutomationRun projection/runtime/event storage；live debugger execution engine
draft/          shared durable draft substrate
public/         exact package facade
```

当前 production DAG：

```text
facade -> authoring/chat/entity/program/resource/run
entity -> presentation -> chat/run
program -> draft
resource -> draft
public -> chat/entity/facade/resource/run
```

整个 package source graph 必须无环，门禁位于 `scripts/__tests__/package_architecture.test.mjs`。

`facade/session.ts` 持有 Agent Session 与持久 Chat turn 的绑定、thinking/tool/browser-action activity 投影以及 terminal reconciliation；`facade/service.ts` 只组合 Chat/Run/Program/Resource/Entity/Build service 与 Workbench command。该 relay 留在 Facade 层，因为 BrowserAction 投影同时需要 Chat 与 Entity，不能让基础 `chat/` 反向依赖 `entity/`。

Workbench 不依赖 Harness `SessionManager` 的完整管理面。`facade/session.ts` 声明 consumer-owned `WorkbenchSessionPort`，只包含 Chat/turn lifecycle 真正需要的 activity/status/start/amend/pause/resume/cancel；Service-owned `SessionManager` 以结构化方式实现该 port。Interaction、retention、reservation 等 Session 管理能力不会泄漏进 Workbench，也不要求测试替身伪装成完整 Manager。

`entity/service.ts` 只声明 Workbench 自己消费的 `EntityKindResolver` 与 `EntityRevealPort`。它不依赖 Runner 的 `RunStepsDeps` 或 Workspace 的 reveal 类型；`@rpa/service/binding` 作为上层 composition point 负责把 Entity Rules provider 与 Workspace reveal capability 适配到这两个窄 port。这样 EntityRef 产品 owner 不需要认识页面执行/Workspace aggregate。

Run runtime 内部同样拆开 mutable execution 与 saved-run lifecycle：`run/runtime/execution.ts` 唯一持有 live/retained debugger control 与 `RunExecutionPort`；`run/runtime/service.ts` 只持有 frozen launch persistence、coordinator、start/restart 与 public projection。Workbench 不依赖完整 `DslDebugExecutionSession`：live observed 阶段只消费 `SavedAutomationObservedSessionPort` 的 `requestPause/requestAbort`，进入 retained pause 后只消费 `SavedAutomationRetainedSessionPort` 的 `advance/crossBarrier`。Harness 的真实 Debug Session 以结构化方式实现两者。历史 Restart 从 `launchStorage` 读取原始 frozen spec，不穿透 live execution state。

## Harness boundary

Workbench 只通过 `@rpa/harness` 精确 facade 消费：

- conversation store/fork；
- Agent execution/program contracts；
- model runtime/settings；
- Session lifecycle/activity；
- retained debugger contracts。

这些是向下依赖。Harness 不 import `@rpa/workbench`。

## Service boundary

`@rpa/service` 是 Workbench 上层 composition：

- Workspace factory 创建 Workbench facade/run/entity/resource services；
- Product command 把 transport command 路由到 Workbench facade；
- HTTP/control/security 仍属于 Service。

Workbench 自己不拥有 Workspace-level service transport。

## Frontend boundary

`@rpa/ex-workbench` 只消费 sanitized frontend Product/Workbench contract，经 `app/extension` transport 调用 backend。它不能 deep-import `@rpa/workbench`，backend 也不能依赖 `@rpa/ex-workbench`。

## 关键不变量

1. Chat、Session、Run、Program Document 是不同 identity/lifecycle。
2. Chat model history 来自 native conversation，不从 UI transcript 重建。
3. Program/Resource persistence 使用 revision CAS；dirty Program、Procedure/Recovery 与 Untitled Script draft 通过共享 `WorkbenchDraftStorage` 跨 backend reconstruction 持久化，并保留原 CAS base。
4. Run 使用 frozen source/revision，并以真实 debugger acknowledgement 驱动 pause/step。
5. EntityRef 不暴露 selector/locator/raw semantic key。
6. Workbench facade 只组合 document/runtime service，不绕过 Runner/Executor。
7. Service 可以依赖 Workbench；Harness 不能反向依赖 Workbench。
8. backend `@rpa/workbench` 与 frontend `@rpa/ex-workbench` 保持 package/runtime 隔离。
9. Build turn 从 `buildPropose` 开始保持 Chat single-writer ownership，直到 `buildCommit` / `buildDiscard` 终结 streaming assistant；authoring 失败立即释放。Script buffer 的 stale-proposal CAS 属于 frontend editor/document owner，backend commit 只结算 Chat/ProgramChange，不直接覆盖 source。
10. Chat event log 采用 storage-first commit：candidate projection 先验证，durable append/prune/delete 成功后才推进 in-memory mirror。filesystem Chat storage 只把 `ENOENT` 视为缺失；corrupt/invalid/I/O failure 必须 `ERR_CHAT_STORAGE` fail-closed，禁止把损坏历史当空 Chat 覆盖。
11. Workbench consumer 只依赖自己真正调用的 Session/Entity/Debug ports；不得为了复用实现类型而要求完整 `SessionManager`、Workspace/Runner runtime 或 `DslDebugExecutionSession`。

## 相关文档

- `docs/Runtime/Workbench.md`
- `docs/Runtime/ProductProjection.md`
- `docs/Contract/WorkbenchProtocol.md`
- `docs/Architecture/WorkbenchInfrastructure.md`
- `docs/Architecture/Packages/Service.md`
- `docs/Architecture/Packages/Harness.md`
- `docs/Architecture/Packages/ExWorkbench.md`
