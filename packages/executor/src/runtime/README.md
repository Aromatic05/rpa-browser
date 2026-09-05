# Executor Runtime Boundary

`packages/executor/src/runtime/` owns **workspace-level long-lived execution integration**. Low-level browser process/context/PageRegistry infrastructure has moved to `@rpa/browser`; high-level Agent/Workbench state lives in `@rpa/harness`.

## Current layout

```text
runtime/
├── actions/      Action WS client / dispatch integration
├── browser/      WorkspaceBrowserSession composition
├── execution/    (workspace, tab) -> Page + trace execution bindings
├── mcp/          workspace MCP control/tool handlers
├── service/      WorkspaceService + PortAllocator
├── workspace/    RuntimeWorkspace / tabs / registry / router / execution lease
└── control_plane.ts
```

## Main objects

| Object | Responsibility |
| --- | --- |
| `RuntimeWorkspace` | Aggregate for one `workspace.name === workflow.name` runtime |
| `WorkspaceRegistry` | Create/list/rename/remove RuntimeWorkspace; active-workspace pointer for explicit control-plane operations |
| `WorkspaceTabs` | Runtime tab identities and real Page handles inside one workspace |
| `WorkspaceBrowserSession` | BrowserContext + Extension readiness + workspace Action WS lifecycle |
| `ExecutionBindings` | Resolve current executable `(workspaceName, tabName)` Page/trace binding for Step executors |
| `WorkspaceExecutionCoordinator` | Mutual exclusion/paused ownership across Agent/MCP/DSL/runner/recording/control |
| `WorkspaceRouter` | Prefix-only routing for workspace-scoped domain actions |
| `ControlPlane` | Global workflow/workspace/log actions that do not belong to a specific workspace router |

Low-level `ContextManager` / `PageRegistry` live in `packages/browser/src/runtime/` and are consumed through `@rpa/browser/*` facades.

## RuntimeWorkspace aggregate

A current RuntimeWorkspace includes at least:

```text
name / workflow
tabs
browserSession
execution coordinator
record control
dsl control
checkpoint control
entityRules runtime
runner control
mcp service/control
agent service/control
router
```

The exact construction is in `workspace/workspace.ts`; this README intentionally describes ownership rather than duplicating every field.

## Routing

WorkspaceRouter forwards by prefix only:

```text
tab.*              -> TabsControl
record.* / play.*  -> RecordControl
checkpoint.record.* -> RecordControl
checkpoint.*       -> CheckpointControl
dsl.*              -> DslControl
entity_rules.*     -> EntityRules runtime
 task.run.*         -> RunnerControl
mcp.*              -> McpControl
agent.*            -> AgentControl
```

Global `workflow.*`, `workspace.*` lifecycle and `log.ext` are handled by `control_plane.ts`, not by WorkspaceRouter.

## Browser boundary

`runtime/browser/browser_session.ts` combines:

```text
@rpa/browser ContextManager/PageRegistry
+ workspace user-data/ports
+ Extension readiness
+ Action WS
+ RuntimeWorkspace tab lifecycle
```

It does not move ContextManager/PageRegistry ownership back into executor.

## Execution ownership

Workspace mutation is serialized through the execution coordinator. Agent/MCP/DSL/runner/recording/control owners cannot independently mutate the same workspace at the same time.

Paused retained execution continues to hold ownership; Pause is not a release operation.

See `docs/Runtime/Runner.md` and `docs/Runtime/WorkspaceAndTab.md`.

## Package boundary

External packages must import runtime capabilities through `packages/executor/src/public/*` / `@rpa/executor/<facade>`. Deep-importing this directory from a sibling package is forbidden by repo-contract.
