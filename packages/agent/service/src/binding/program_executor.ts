import {
    executeStepWithRuntimeContracts,
    type RunStepsDeps,
} from '@rpa/runner/runtime';
import type {PageSnapshotSessionEntry} from '@rpa/executor/session';
import type {SelectOptionKind} from '@rpa/script/steps';
import {materializeReferencedCheckpointRuntimeSnapshot} from '@rpa/executor/language';
import {isAutomaticRecoveryCheckpoint} from '@rpa/script/checkpoint';
import {
    checkpointRuntimeSnapshotFromImage,
    type CheckpointRuntimeSnapshot,
    type CheckpointRuntimeSnapshotImage,
} from '@rpa/executor/language';
import type {Checkpoint} from '@rpa/script/checkpoint';
import type {EffectReversibility} from '@rpa/script/effects';
import {compileDslSource, type StepExecutionPort} from '@rpa/executor/language';
import {DslDebugAbortError} from '@rpa/executor/debug';
import {createCredentialResolvingStepExecutor} from '@rpa/executor/language';
import {createDenyAllCredentialResolver, type CredentialResolver} from '@rpa/shared/security';
import {
    DslParseError,
    DslValidationError,
    type DslDiagnostic,
    UnsupportedError,
} from '@rpa/script/syntax';
import {createDslDebugExecutionSession} from '@rpa/harness/debug';
import type {DslDebugPort} from '@rpa/executor/debug';
import type {
    DslDebugExecutionSession,
    DslDebugTerminalFailure,
} from '@rpa/harness/debug';
import {createWorkspaceWorldViewSource} from '@rpa/harness/observation';
import type {WorldViewSource} from '@rpa/harness/observation';
import {tryRetainedRecovery} from '@rpa/harness/debug';
import type {RetainedRecoverySummary} from '@rpa/harness/debug';
import type {
    AgentProgram,
    AgentProgramExecutionStart,
    AgentProgramExecutor,
} from '@rpa/harness/execution';
import type {AgentProgramEffectSummary, AgentProgramExecutionSummary} from '@rpa/harness/execution';
import {exportProgramExecutionImage, rehydrateProgramExecutionImage} from '@rpa/harness/continuation';
import {
    jsonRoundTripWorkspaceContinuationImage,
    parseWorkspaceContinuationImage,
    WORKSPACE_CONTINUATION_IMAGE_SCHEMA,
    WORKSPACE_CONTINUATION_IMAGE_VERSION,
} from '@rpa/harness/continuation';

const runtimeImages = new WeakMap<DslDebugExecutionSession, CheckpointRuntimeSnapshotImage>();

const DEFAULT_BARRIER_ON: readonly EffectReversibility[] = Object.freeze(['irreversible']);

const OBSERVED_NODE_ID_PATTERN = /^obs:\d+:\d+$/u;
const SELECTABLE_CONTROL_PRIORITY: readonly SelectOptionKind[] = [
    'custom_select',
    'native_select',
    'radio_group',
    'checkbox_group',
];
const TOGGLE_INPUT_TYPES = new Set(['checkbox', 'radio']);
const TOGGLE_INPUT_ROLES = new Set(['checkbox', 'radio', 'switch']);
const NON_WRAPPER_CONTAINER_TAGS = new Set([
    'html', 'body', 'form', 'fieldset', 'main', 'section', 'article',
    'nav', 'header', 'footer', 'aside', 'table', 'thead', 'tbody', 'tfoot',
    'tr', 'td', 'th', 'ul', 'ol', 'dl', 'dialog',
]);
const PREFERRED_WRAPPER_TAGS = new Set(['label', 'button']);
const PREFERRED_WRAPPER_ROLES = new Set(['switch', 'checkbox', 'radio', 'button']);
const OTHER_INTERACTIVE_TAGS = new Set(['input', 'button', 'select', 'textarea', 'a']);
const MAX_WRAPPER_ANCESTOR_DEPTH = 3;

const normalizeText = (value: string | undefined): string | undefined => {
    const normalized = value?.replace(/\s+/g, ' ').trim();
    return normalized && normalized.length > 0 ? normalized : undefined;
};

const normalizeLower = (value: string | undefined): string => normalizeText(value)?.toLowerCase() ?? '';

const readNodeSemanticRole = (
    observation: PageSnapshotSessionEntry['capture']['control']['observation'],
    nodeId: string,
): string => {
    const a11yRole = normalizeLower(observation.accessibility[nodeId]?.role);
    if (a11yRole) {return a11yRole;}
    const domRole = normalizeLower(Object.hasOwn(observation.attributes, nodeId) ? observation.attributes[nodeId].role : undefined);
    if (domRole) {return domRole;}
    return normalizeLower(Object.hasOwn(observation.nodes, nodeId) ? observation.nodes[nodeId].tag : undefined);
};

const hasVisibleObservationBox = (
    entry: PageSnapshotSessionEntry,
    nodeId: string,
): boolean => {
    const observation = entry.capture.control.observation;
    if (!Object.hasOwn(observation.activity, nodeId)) {return false;}
    const activity = observation.activity[nodeId];
    if (!activity.rendered || activity.hiddenByStyle || activity.inert || !activity.subtreeActive) {
        return false;
    }
    if (!activity.selfHasBox) {return false;}
    const geometryItems = Object.hasOwn(observation.geometry, nodeId) ? observation.geometry[nodeId] : [];
    if (geometryItems.length === 0) {return true;}
    const geometry = geometryItems.find((item) => item.space === 'top-css-viewport') ?? geometryItems[0];
    return geometry.rect.width > 0 && geometry.rect.height > 0;
};

const isVisibleActiveWrapper = (
    entry: PageSnapshotSessionEntry,
    nodeId: string,
): boolean => {
    const observation = entry.capture.control.observation;
    if (!Object.hasOwn(observation.activity, nodeId)) {return false;}
    return observation.activity[nodeId].ariaExposed !== false && hasVisibleObservationBox(entry, nodeId);
};

const isHiddenToggleInput = (
    entry: PageSnapshotSessionEntry,
    nodeId: string,
): boolean => {
    const observation = entry.capture.control.observation;
    if (!Object.hasOwn(observation.nodes, nodeId) || !Object.hasOwn(observation.activity, nodeId)) {
        return false;
    }
    const node = observation.nodes[nodeId];
    if (normalizeLower(node.tag) !== 'input') {return false;}
    const activity = observation.activity[nodeId];
    if (activity.inert) {return false;}
    if (hasVisibleObservationBox(entry, nodeId)) {return false;}
    const attrs = Object.hasOwn(observation.attributes, nodeId) ? observation.attributes[nodeId] : {};
    const runtime = observation.runtimeState[nodeId];
    const attrType = Object.hasOwn(attrs, 'type') ? attrs.type : undefined;
    const inputType = normalizeLower(attrType ?? runtime?.type);
    const role = readNodeSemanticRole(observation, nodeId);
    return TOGGLE_INPUT_TYPES.has(inputType) || TOGGLE_INPUT_ROLES.has(role);
};

const hasOtherInteractiveDescendants = (
    observation: PageSnapshotSessionEntry['capture']['control']['observation'],
    rootId: string,
    allowedInputNodeId: string,
): boolean => {
    const stack = [...(Object.hasOwn(observation.children, rootId) ? observation.children[rootId] : [])];
    while (stack.length > 0) {
        const current = stack.pop();
        if (!current || current === allowedInputNodeId) {continue;}
        const tag = Object.hasOwn(observation.nodes, current) ? normalizeLower(observation.nodes[current].tag) : '';
        if (OTHER_INTERACTIVE_TAGS.has(tag)) {return true;}
        if (Object.hasOwn(observation.children, current)) {
            stack.push(...observation.children[current]);
        }
    }
    return false;
};

const resolveVisibleHiddenInputWrapper = (
    entry: PageSnapshotSessionEntry,
    inputNodeId: string,
): string | undefined => {
    const snapshot = entry.capture.control;
    const observation = snapshot.observation;
    if (!Object.hasOwn(observation.nodes, inputNodeId) || !Object.hasOwn(observation.activity, inputNodeId)) {
        return undefined;
    }
    const inputNode = observation.nodes[inputNodeId];
    if (normalizeLower(inputNode.tag) === 'input' && !observation.activity[inputNodeId].inert) {
        const attrs = Object.hasOwn(observation.attributes, inputNodeId) ? observation.attributes[inputNodeId] : {};
        const runtime = observation.runtimeState[inputNodeId];
        const inputType = normalizeLower(attrs.type || runtime?.type);
        const role = readNodeSemanticRole(observation, inputNodeId);
        if (TOGGLE_INPUT_TYPES.has(inputType) || TOGGLE_INPUT_ROLES.has(role)) {
            const owningIds = Object.hasOwn(snapshot.controls.byNodeId, inputNodeId)
                ? snapshot.controls.byNodeId[inputNodeId]
                : [];
            for (const controlId of owningIds) {
                if (!Object.hasOwn(snapshot.controls.controls, controlId)) {continue;}
                const control = snapshot.controls.controls[controlId];
                if (control.kind === 'radio_group' || control.kind === 'checkbox_group') {continue;}
                const triggerId = control.triggerNodeId;
                if (!triggerId || triggerId === inputNodeId || !Object.hasOwn(observation.nodes, triggerId)) {continue;}
                const candidateNode = observation.nodes[triggerId];
                if (candidateNode.scopeId !== inputNode.scopeId) {continue;}
                if (NON_WRAPPER_CONTAINER_TAGS.has(normalizeLower(candidateNode.tag))) {continue;}
                if (isVisibleActiveWrapper(entry, triggerId)) {return triggerId;}
            }
        }
    }
    if (!isHiddenToggleInput(entry, inputNodeId)) {return undefined;}

    const owningControlIds = Object.hasOwn(snapshot.controls.byNodeId, inputNodeId)
        ? snapshot.controls.byNodeId[inputNodeId]
        : [];
    for (const controlId of owningControlIds) {
        if (!Object.hasOwn(snapshot.controls.controls, controlId)) {continue;}
        const control = snapshot.controls.controls[controlId];
        if (control.kind === 'radio_group' || control.kind === 'checkbox_group') {continue;}
        for (const candidateId of [control.triggerNodeId, control.controlNodeId, control.rootNodeId]) {
            if (!candidateId || candidateId === inputNodeId || !Object.hasOwn(observation.nodes, candidateId)) {continue;}
            const candidateNode = observation.nodes[candidateId];
            if (candidateNode.scopeId !== inputNode.scopeId) {continue;}
            if (NON_WRAPPER_CONTAINER_TAGS.has(normalizeLower(candidateNode.tag))) {continue;}
            if (isVisibleActiveWrapper(entry, candidateId)) {return candidateId;}
        }
    }

    let immediateParentFallback: string | undefined;
    let current = observation.parents[inputNodeId];
    for (let depth = 1; depth <= MAX_WRAPPER_ANCESTOR_DEPTH && current; depth += 1) {
        if (!Object.hasOwn(observation.nodes, current)) {break;}
        const currentNode = observation.nodes[current];
        if (currentNode.scopeId !== inputNode.scopeId) {break;}
        const tag = normalizeLower(currentNode.tag);
        if (NON_WRAPPER_CONTAINER_TAGS.has(tag)) {break;}
        if (isVisibleActiveWrapper(entry, current)) {
            const role = readNodeSemanticRole(observation, current);
            if (PREFERRED_WRAPPER_TAGS.has(tag) || PREFERRED_WRAPPER_ROLES.has(role)) {
                return current;
            }
            if (depth === 1 && !hasOtherInteractiveDescendants(observation, current, inputNodeId)) {
                immediateParentFallback = current;
            }
        }
        current = observation.parents[current];
    }
    if (immediateParentFallback) {return immediateParentFallback;}

    const inputAttrs = Object.hasOwn(observation.attributes, inputNodeId) ? observation.attributes[inputNodeId] : {};
    const inputId = normalizeText(inputAttrs.id);
    if (inputId) {
        const associatedLabel = Object.keys(observation.nodes).find((candidateId) => {
            const candidateNode = observation.nodes[candidateId];
            if (candidateNode.scopeId !== inputNode.scopeId) {return false;}
            if (normalizeLower(candidateNode.tag) !== 'label') {return false;}
            const candidateAttrs = Object.hasOwn(observation.attributes, candidateId)
                ? observation.attributes[candidateId]
                : {};
            return candidateAttrs.for === inputId && isVisibleActiveWrapper(entry, candidateId);
        });
        if (associatedLabel) {return associatedLabel;}
    }

    return undefined;
};

const isSelectableControlKind = (kind: string): kind is SelectOptionKind =>
    kind === 'custom_select'
    || kind === 'native_select'
    || kind === 'radio_group'
    || kind === 'checkbox_group';

const detectSelectableControlKind = (
    entry: PageSnapshotSessionEntry,
    nodeId: string,
    originalNodeId?: string,
): SelectOptionKind | undefined => {
    const controls = entry.capture.control.controls;
    const candidateNodeIds = originalNodeId && originalNodeId !== nodeId ? [nodeId, originalNodeId] : [nodeId];
    const kinds = new Set<SelectOptionKind>();
    for (const candidateNodeId of candidateNodeIds) {
        const controlIds = Object.hasOwn(controls.byNodeId, candidateNodeId)
            ? controls.byNodeId[candidateNodeId]
            : [];
        for (const controlId of controlIds) {
            if (!Object.hasOwn(controls.controls, controlId)) {continue;}
            const kind = controls.controls[controlId].kind;
            if (isSelectableControlKind(kind)) {
                kinds.add(kind);
            }
        }
    }
    for (const preferred of SELECTABLE_CONTROL_PRIORITY) {
        if (kinds.has(preferred)) {return preferred;}
    }
    return undefined;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {return false;}
    const prototype: unknown = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
};

const hydrateInputValue = (value: unknown, entry: PageSnapshotSessionEntry): unknown => {
    if (typeof value === 'string') {
        if (!OBSERVED_NODE_ID_PATTERN.test(value)) {return value;}
        if (!Object.hasOwn(entry.capture.control.observation.nodes, value)) {return value;}
        const wrapperNodeId = resolveVisibleHiddenInputWrapper(entry, value);
        const resolvedNodeId = wrapperNodeId ?? value;
        const controlKind = detectSelectableControlKind(entry, resolvedNodeId, value);
        if (wrapperNodeId !== undefined || controlKind !== undefined) {
            return {
                nodeId: resolvedNodeId,
                ...(controlKind ? {controlKind} : {}),
            };
        }
        return value;
    }
    if (Array.isArray(value)) {
        return value.map((item) => hydrateInputValue(item, entry));
    }
    if (isPlainObject(value)) {
        if (typeof value.nodeId === 'string' && OBSERVED_NODE_ID_PATTERN.test(value.nodeId)) {
            const cloned = structuredClone(value);
            if (!Object.hasOwn(entry.capture.control.observation.nodes, value.nodeId)) {
                return cloned;
            }
            const originalNodeId = value.nodeId;
            const wrapperNodeId = value.resolve === undefined
                ? resolveVisibleHiddenInputWrapper(entry, originalNodeId)
                : undefined;
            const resolvedNodeId = wrapperNodeId ?? originalNodeId;
            if (wrapperNodeId !== undefined) {
                cloned.nodeId = resolvedNodeId;
            }
            if (cloned.controlKind === undefined) {
                const controlKind = detectSelectableControlKind(entry, resolvedNodeId, originalNodeId);
                if (controlKind !== undefined) {
                    cloned.controlKind = controlKind;
                }
            }
            return cloned;
        }
        return Object.fromEntries(
            Object.entries(value).map(([key, item]) => [key, hydrateInputValue(item, entry)]),
        );
    }
    return structuredClone(value);
};

export const hydrateProgramInputTargets = (
    input: Readonly<Record<string, unknown>>,
    entry: PageSnapshotSessionEntry | undefined,
): Record<string, unknown> => {
    if (!entry) {return structuredClone(input);}
    return hydrateInputValue(input, entry) as Record<string, unknown>;
};

const readActivePageSessionEntry = (deps: RunStepsDeps): PageSnapshotSessionEntry | undefined => {
    try {
        const workspace = deps.workspace();
        const tabs = workspace.tabs as Partial<typeof workspace.tabs> | undefined;
        const activePage = tabs?.getActiveTab?.()?.page ?? null;
        const isPageOpen = (page: unknown): page is NonNullable<typeof activePage> =>
            Boolean(page) && !(typeof (page as {isClosed?: unknown}).isClosed === 'function'
                && (page as {isClosed: () => boolean}).isClosed());
        const page = isPageOpen(activePage)
            ? activePage
            : tabs?.listTabs?.().find((tab) => isPageOpen(tab.page))?.page;
        if (!page) {return undefined;}
        const pageSession = deps.pageSession as Partial<typeof deps.pageSession> | undefined;
        return pageSession?.read?.(page);
    } catch {
        return undefined;
    }
};

export type CreateWorkspaceProgramExecutorOptions = {
    workspaceName: string;
    deps: RunStepsDeps;
    runWorkspaceExecution: <T>(actionType: string, run: () => Promise<T>) => Promise<T>;
    credentialResolver?: CredentialResolver;
    worldViewSource?: WorldViewSource;
    barrierOn?: readonly EffectReversibility[];
};

export type WorkspaceProgramExecutor = AgentProgramExecutor & {
    preflight: (program: AgentProgram) => Promise<Readonly<{
        executable: boolean;
        diagnostics: readonly DslDiagnostic[];
    }>>;
    executeObserved: (
        program: AgentProgram,
        observer: DslDebugPort,
        onSession?: (session: DslDebugExecutionSession) => void,
    ) => Promise<AgentProgramExecutionStart>;
    exportContinuation: (start: AgentProgramExecutionStart) => unknown;
    restoreContinuation: (image: unknown) => Promise<
        | Readonly<{ok: true; start: AgentProgramExecutionStart}>
        | Readonly<{ok: false; error: Readonly<{code: string; message: string}>}>
    >;
};

const invalidProgram = (
    program: AgentProgram,
    error: DslParseError | DslValidationError | UnsupportedError,
): AgentProgramExecutionStart => ({
    summary: {
        source: program.source,
        input: structuredClone(program.input),
        status: 'invalid',
        error: {
            code: error.code,
            message: error.message,
            ...('diagnostics' in error ? {details: structuredClone(error.diagnostics)} : {}),
        },
        effects: [],
    },
});

const effectSummaries = (session: DslDebugExecutionSession): readonly AgentProgramEffectSummary[] =>
    session.auditEffects().map((record) => Object.freeze({
        sequence: record.sequence,
        stepName: record.effect.stepName,
        status: record.outcome.status,
        worldBefore: structuredClone(record.worldBefore.revision),
        worldAfter: structuredClone(record.worldAfter.revision),
        ...(record.compensates ? {compensates: record.compensates.effectSequence} : {}),
    }));

const normalizeFailure = (error: unknown): DslDebugTerminalFailure => {
    if (error && typeof error === 'object') {
        const value = error as {code?: unknown; message?: unknown; details?: unknown};
        return Object.freeze({
            code: typeof value.code === 'string' ? value.code : 'ERR_DSL_RUNTIME',
            message: typeof value.message === 'string' ? value.message : 'DSL execution failed',
            ...(value.details === undefined ? {} : {details: structuredClone(value.details)}),
        });
    }
    return Object.freeze({
        code: 'ERR_DSL_RUNTIME',
        message: typeof error === 'string' ? error : 'DSL execution failed',
    });
};

const listRecoveryCheckpoints = (
    provider: {listCheckpoints?: () => Checkpoint[]},
): Checkpoint[] => {
    try {
        return provider.listCheckpoints?.() ?? [];
    } catch {
        return [];
    }
};

const lockedDebugSession = (
    session: DslDebugExecutionSession,
    runWorkspaceExecution: CreateWorkspaceProgramExecutorOptions['runWorkspaceExecution'],
): DslDebugExecutionSession => {
    const locked: DslDebugExecutionSession = {
        ...session,
        commit: (continuationId) => runWorkspaceExecution(
            'agent.program.commit',
            () => session.commit(continuationId),
        ),
        rollback: (continuationId, savepointId, options) => runWorkspaceExecution(
            'agent.program.rollback',
            () => session.rollback(continuationId, savepointId, options),
        ),
        rewind: (continuationId, savepointId, options) => runWorkspaceExecution(
            'agent.program.rewind',
            () => session.rewind(continuationId, savepointId, options),
        ),
        refresh: (continuationId) => runWorkspaceExecution(
            'agent.program.refresh',
            () => session.refresh(continuationId),
        ),
        crossBarrier: (continuationId) => runWorkspaceExecution(
            'agent.program.cross_barrier',
            () => session.crossBarrier(continuationId),
        ),
        advance: (continuationId, mode) => runWorkspaceExecution(
            'agent.program.advance',
            () => session.advance(continuationId, mode),
        ),
    };
    const image = runtimeImages.get(session);
    if (image) {runtimeImages.set(locked, image);}
    return locked;
};

const summary = (
    program: AgentProgram,
    session: DslDebugExecutionSession,
    status: AgentProgramExecutionSummary['status'],
    options: Readonly<{text?: string; error?: AgentProgramExecutionSummary['error']; recovery?: RetainedRecoverySummary}> = {},
): AgentProgramExecutionSummary => ({
    source: program.source,
    input: structuredClone(program.input),
    status,
    ...(options.text ? {text: options.text} : {}),
    ...(options.error ? {error: options.error} : {}),
    ...(options.recovery ? {recovery: options.recovery} : {}),
    effects: effectSummaries(session),
});

const createProgramRuntimePorts = (
    options: CreateWorkspaceProgramExecutorOptions,
    runtime: CheckpointRuntimeSnapshot,
) => {
    const worldViewSource = options.worldViewSource ?? createWorkspaceWorldViewSource({
        workspaceName: options.workspaceName,
        deps: options.deps,
    });
    const resolver = options.credentialResolver ?? createDenyAllCredentialResolver();
    const executeStep = (step: Parameters<typeof executeStepWithRuntimeContracts>[0]) =>
        executeStepWithRuntimeContracts(step, options.workspaceName, options.deps, {
            checkpointProvider: runtime.provider,
            entityRulesProvider: runtime.entityRulesProvider,
            entityRulesResolver: runtime.entityRulesResolver,
            resolveResolver: runtime.resolveResolver,
        });
    const executeWithCredentials = createCredentialResolvingStepExecutor({resolver, execute: executeStep});
    const stepExecutionPort: StepExecutionPort = {
        execute: async (step, precondition) => await executeWithCredentials(step, precondition),
    };
    return {
        worldViewSource,
        stepExecutionPort,
        compensationPort: {execute: executeStep},
    };
};

export const createWorkspaceProgramExecutor = (
    options: CreateWorkspaceProgramExecutorOptions,
): WorkspaceProgramExecutor => {
    const prepareProgram = (program: AgentProgram):
        | Readonly<{ok: true; runtime: CheckpointRuntimeSnapshot}>
        | Readonly<{ok: false; error: DslParseError | DslValidationError | UnsupportedError}> => {
        const workspace = options.deps.workspace();
        const checkpointProvider = workspace.checkpoint.getProvider(workspace.workflow);
        try {
            const allCheckpoints = listRecoveryCheckpoints(checkpointProvider);
            const recoveryCheckpoints = allCheckpoints.filter(isAutomaticRecoveryCheckpoint);
            const checkpointStepResolves = Object.fromEntries(recoveryCheckpoints.map((checkpoint) => [
                checkpoint.id,
                checkpointProvider.getCheckpointResolves?.(checkpoint.id) ?? {},
            ]));
            const checkpointBodies = Object.fromEntries(recoveryCheckpoints.flatMap((checkpoint) => {
                const body = checkpointProvider.getCheckpointBody?.(checkpoint.id);
                return body ? [[checkpoint.id, body.source] as const] : [];
            }));
            const recoverySources = Object.values(checkpointBodies);
            const runtime = materializeReferencedCheckpointRuntimeSnapshot({
                sources: [program.source, ...recoverySources],
                checkpointProvider,
                checkpoints: allCheckpoints,
                checkpointStepResolves,
                checkpointBodies,
                workflow: workspace.workflow,
                entityRulesProvider: workspace.entityRules.getProvider(workspace.workflow),
            });
            compileDslSource(program.source, runtime.entityRulesResolver, runtime.resolveResolver, {
                input: program.input,
            });
            return {ok: true, runtime};
        } catch (error) {
            if (error instanceof DslParseError || error instanceof DslValidationError || error instanceof UnsupportedError) {
                return {ok: false, error};
            }
            throw error;
        }
    };
    const preflight = (program: AgentProgram) => {
        const prepared = prepareProgram(program);
        if (prepared.ok) {return Promise.resolve({executable: true, diagnostics: []});}
        const error = prepared.error;
        return Promise.resolve({
            executable: false,
            diagnostics: 'diagnostics' in error
                ? structuredClone(error.diagnostics)
                : [{code: error.code, message: error.message}],
        });
    };
    const executeProgram = async (
        program: AgentProgram,
        observer?: DslDebugPort,
        onSession?: (session: DslDebugExecutionSession) => void,
    ): Promise<AgentProgramExecutionStart> => {
        return await options.runWorkspaceExecution('agent.program.start', async () => {
            const prepared = prepareProgram(program);
            if (!prepared.ok) {return invalidProgram(program, prepared.error);}
            const runtime = prepared.runtime;

            const {worldViewSource, stepExecutionPort, compensationPort} = createProgramRuntimePorts(options, runtime);
            const activeSessionEntry = readActivePageSessionEntry(options.deps);
            const hydratedInput = hydrateProgramInputTargets(program.input, activeSessionEntry);

        const session = createDslDebugExecutionSession({
            source: program.source,
            context: {
                workspaceName: options.workspaceName,
                deps: options.deps,
                input: hydratedInput,
                checkpointProvider: runtime.provider,
                entityRulesResolver: runtime.entityRulesResolver,
                resolveResolver: runtime.resolveResolver,
                stepExecutionPort,
            },
            worldViewSource,
            compensationPort,
            debug: {
                initialMode: program.debug?.initialMode ?? 'continue',
                ...(program.debug?.breakpoints === undefined ? {} : {breakpoints: program.debug.breakpoints}),
                breakOnFailure: true,
                barrierOn: options.barrierOn ? [...options.barrierOn] : [...DEFAULT_BARRIER_ON],
                barrierResumeMode: 'continue',
            },
            ...(observer ? {observer} : {}),
        });
        if (runtime.image) {runtimeImages.set(session, runtime.image);}
        onSession?.(session);
        const initial = await Promise.race([
            session.waitForPause().then((pause) => ({status: 'paused' as const, pause})),
            session.waitForCompletion().then(
                (completed) => ({
                    status: 'completed' as const,
                    output: structuredClone(completed.scope.output),
                }),
                (error: unknown) => error instanceof DslDebugAbortError
                    ? ({status: 'aborted' as const})
                    : ({status: 'failed' as const, failure: normalizeFailure(error)}),
            ),
        ]);
        if (initial.status === 'completed') {
            return {
                summary: summary(program, session, 'completed', {text: JSON.stringify(initial.output)}),
            };
        }
        if (initial.status === 'failed') {
            return {
                summary: summary(program, session, 'failed', {
                    text: initial.failure.message,
                    error: {
                        code: initial.failure.code,
                        message: initial.failure.message,
                        ...(initial.failure.details === undefined ? {} : {details: initial.failure.details}),
                    },
                }),
            };
        }
        if (initial.status === 'aborted') {
            return {summary: summary(program, session, 'aborted', {text: 'program execution was aborted'})};
        }
        const retainedRecovery = initial.pause.reason === 'failure'
            ? await tryRetainedRecovery({session, pause: initial.pause, runtime})
            : {status: 'none' as const};
        if (retainedRecovery.status === 'recovered_with_retry') {
            const advance = retainedRecovery.advance;
            if (advance.status === 'completed') {
                return {
                    summary: summary(program, session, 'completed', {
                        text: JSON.stringify(advance.output),
                        recovery: retainedRecovery.summary,
                    }),
                };
            }
            if (advance.status === 'failed') {
                return {
                    summary: summary(program, session, 'failed', {
                        text: advance.failure.message,
                        error: {code: advance.failure.code, message: advance.failure.message},
                        recovery: retainedRecovery.summary,
                    }),
                };
            }
            if (advance.status === 'aborted') {
                return {
                    summary: summary(program, session, 'aborted', {
                        text: 'program execution was aborted',
                        recovery: retainedRecovery.summary,
                    }),
                };
            }
            if (advance.status === 'conflict') {
                return {
                    summary: summary(program, session, 'paused', {recovery: retainedRecovery.summary}),
                    debug: {session: lockedDebugSession(session, options.runWorkspaceExecution), pause: retainedRecovery.pause},
                };
            }
            return {
                summary: summary(program, session, 'paused', {recovery: retainedRecovery.summary}),
                debug: {session: lockedDebugSession(session, options.runWorkspaceExecution), pause: advance.pause},
            };
        }
        if (retainedRecovery.status === 'recovered'
            || retainedRecovery.status === 'recovery_failed'
            || retainedRecovery.status === 'needs_approval') {
            return {
                summary: summary(program, session, 'paused', {recovery: retainedRecovery.summary}),
                debug: {session: lockedDebugSession(session, options.runWorkspaceExecution), pause: retainedRecovery.pause},
            };
        }
        return {
            summary: summary(program, session, 'paused'),
            debug: {
                session: lockedDebugSession(session, options.runWorkspaceExecution),
                pause: initial.pause,
            },
        };
    });
    };
    const exportContinuation = (start: AgentProgramExecutionStart): unknown => {
        if (!start.debug) {throw new Error('program is not paused and cannot be continued');}
        const runtimeImage = runtimeImages.get(start.debug.session);
        if (!runtimeImage) {throw new Error('workspace runtime image is unavailable');}
        const execution = exportProgramExecutionImage(start.debug.session);
        if (!execution.ok) {throw new Error(execution.error.message);}
        const roundTrip = jsonRoundTripWorkspaceContinuationImage({
            schema: WORKSPACE_CONTINUATION_IMAGE_SCHEMA,
            version: WORKSPACE_CONTINUATION_IMAGE_VERSION,
            workspaceName: options.workspaceName,
            program: {
                source: start.summary.source,
                input: structuredClone(start.summary.input),
            },
            execution: execution.image,
            runtime: runtimeImage,
        });
        if (!roundTrip.ok) {throw new Error(roundTrip.error.message);}
        return roundTrip.image;
    };
    const restoreContinuation = async (value: unknown) => {
        const parsed = parseWorkspaceContinuationImage(value);
        if (!parsed.ok) {return parsed;}
        if (parsed.image.workspaceName !== options.workspaceName) {
            return {ok: false as const, error: {code: 'ERR_CONTINUATION_WORLD_CONFLICT', message: 'continuation belongs to a different workspace'}};
        }
        const runtime = checkpointRuntimeSnapshotFromImage(parsed.image.runtime);
        const {worldViewSource, stepExecutionPort, compensationPort} = createProgramRuntimePorts(options, runtime);
        const program: AgentProgram = {
            source: parsed.image.program.source,
            input: structuredClone(parsed.image.program.input),
        };
        const rehydrated = await rehydrateProgramExecutionImage(parsed.image.execution, {
            worldViewSource,
            context: {
                workspaceName: options.workspaceName,
                deps: options.deps,
                input: structuredClone(program.input),
                checkpointProvider: runtime.provider,
                entityRulesResolver: runtime.entityRulesResolver,
                resolveResolver: runtime.resolveResolver,
                stepExecutionPort,
            },
            compensationPort,
        });
        if (!rehydrated.ok) {return rehydrated;}
        if (runtime.image) {runtimeImages.set(rehydrated.session, runtime.image);}
        return {
            ok: true as const,
            start: {
                summary: summary(program, rehydrated.session, 'paused'),
                debug: {
                    session: lockedDebugSession(rehydrated.session, options.runWorkspaceExecution),
                    pause: rehydrated.pause,
                },
            },
        };
    };
    return Object.assign(executeProgram, {
        preflight,
        executeObserved: (
            program: AgentProgram,
            observer: DslDebugPort,
            onSession?: (session: DslDebugExecutionSession) => void,
        ) => executeProgram(program, observer, onSession),
        exportContinuation,
        restoreContinuation,
    });
};

export const createWorkspaceContinuationRestorer = (
    options: CreateWorkspaceProgramExecutorOptions,
): WorkspaceProgramExecutor['restoreContinuation'] => {
    const executor = createWorkspaceProgramExecutor(options);
    return (image: unknown) => executor.restoreContinuation(image);
};
