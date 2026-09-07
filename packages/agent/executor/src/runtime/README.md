# Executor Runtime Boundary

`packages/agent/executor/src/runtime/` owns executor-local runtime contracts and long-lived execution services. It does not own Workspace lifecycle or browser infrastructure.

## Current layout

```text
runtime/
├── context.ts      ExecutorWorkspaceContext and browser/tab ports
├── control/        control-eval execution bridge
├── execution/      page bindings and workspace execution lease
├── mcp/            workspace MCP runtime/control adapters
└── service/        generic WorkspaceService and PortAllocator contracts
```

## Workspace boundary

The executor never imports `@rpa/workspace` and never sees `WorkspaceRegistry`. Callers provide an `ExecutorWorkspaceContext` built by the Workspace aggregate.

```text
Workspace
  -> toExecutorWorkspaceContext()
  -> ExecutorWorkspaceContext
  -> executor handlers
```

Browser access follows the same dependency rule. Executor declares `ExecutorPageRegistryPort` and `WorkspaceBrowserPort`; the concrete BrowserSession/PageRegistry implementation lives in `packages/agent/workspace/src/browser/`.

## Execution ownership

`runtime/execution/workspace.ts` serializes incompatible side effects through the workspace execution lease. Agent/MCP/DSL/runner/recording/control owners cannot independently mutate the same Workspace at the same time.

Paused retained execution continues to hold ownership; Pause is not a release operation.

`runtime/execution/bindings.ts` binds executor trace tools to concrete Pages supplied through the browser port. It may await/create/close Page bindings through `ExecutorPageRegistryPort`, but it does not own BrowserContext or PageRegistry lifecycle.

## MCP

`mcp/` contains execution-side MCP service/control adapters. Global Workspace discovery and lifecycle remain in `@rpa/control`; concrete browser/session ownership remains in `@rpa/workspace`.

See `docs/Runtime/Runner.md`, `docs/Runtime/WorkspaceAndTab.md`, and `docs/Runtime/BrowserSession.md`.
