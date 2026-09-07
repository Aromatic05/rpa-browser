# Workflow Boundary

Workflow is the workspace-scoped **artifact persistence and mutation transaction** layer.

Current authority docs:

- `docs/Runtime/Workflow.md`
- `docs/Contract/ArtifactContract.md`

## Identity

Hard invariant:

```text
workspace.name === workflow.name
```

`Workflow.name` is the persisted workflow identity. Workflow actions use explicit workflow naming fields; workspace-scoped authoring actions use `action.workspaceName`.

## Public package facade

```text
@rpa/workflow/artifact
@rpa/workflow/storage
```

`artifact` owns persisted models/validation/revisions; `storage` owns codecs, the Workflow aggregate, filesystem lifecycle and mutation locks.

## Internal ownership

```text
artifact/  pure models / validation / revision
storage/   codecs / Workflow aggregate / filesystem / transaction
public/    artifact + storage facades
```

The internal dependency direction is `storage -> artifact`; artifact code never reads the filesystem.

Artifact kinds:

```text
dsl
checkpoint
recording
entity_rules
```

## Current root

Default runtime root from the Agent app working directory:

```text
app/agent/.artifacts/workflows/<workflowName>/
```

Inside one workflow:

```text
workflow.yaml
dsls/
checkpoints/
recordings/
entity_rules/
.locks/
```

## Control-plane lifecycle

Supported workflow lifecycle actions include:

```text
workflow.list
workflow.create
workflow.open
workflow.rename
workflow.saveAs
workflow.resetDefault
```

`workflow.open` loads/creates the Workspace shell and selects it. It **does not start BrowserSession, create a business tab or navigate**.

## Workspace authoring

Examples:

```text
dsl.get/save/validate/test/run
checkpoint.list/get/save/delete
record.*
entity_rules.*
```

These operations use the already selected explicit `action.workspaceName`; they do not guess from an active workflow fallback.

## Manifest / catalog authority

`workflow.yaml.name` and `entry.dsl` are source-of-truth fields.

`catalog` is derived/cache metadata:

- valid filesystem artifact is visible without catalog membership;
- stale catalog entry whose artifact is gone is ignored;
- partially present/corrupt artifact is still an error;
- save/delete reconciles affected metadata.

## Revision / CAS

DSL/checkpoint/entity-rule mutations expose `artifactRevision` and accept `expectedRevision`.

Comparison and mutation occur under the same Workflow filesystem lock. Direct filesystem edits completed before CAS naturally change the semantic revision and make old editor revisions stale.

A raw external process writing concurrently without the lock is not a participant in this transaction protocol.

## Mutation transaction

Workflow mutation uses filesystem locking + artifact snapshot/restore boundaries. Rename/copy/delete inspect actual artifacts, not just catalog rows.

Stale lock reclamation is generation-aware; delayed old reclaimer must not delete a new owner lock.

## Runtime separation

- Workflow persistence never stores Playwright Page/Locator.
- Checkpoint runtime receives loaded checkpoint/body/resolve objects, not YAML paths.
- DSL runtime receives providers/resolvers, not direct filesystem reads.
- Snapshot core does not read Workflow.
- Entity Rules persistence is Workflow-owned; Entity Rules QueryPlan core lives in `@rpa/script/query`.
- Action protocol is owned by `@rpa/control`.

## Two checkpoint domains

```text
Workflow checkpoint artifact  -> Procedure / Recovery
Task runner checkpoint        -> run cursor/status durability
```

They share a word but not persistence semantics.

## Legacy paths removed

No current primary artifact path uses:

```text
steps/<recordingName>/
dsl/<dslName>.dsl
scene-based workflow
workflow:<name> identity
```
