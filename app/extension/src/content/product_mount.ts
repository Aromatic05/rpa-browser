/**
 * Product mount — the content-surface entry that wires the product controller
 * to the product shell. Idempotent: the second call returns a passive handle and
 * never starts a second controller or panel. Developer mode stays a separate,
 * in-panel surface; the legacy debug panel only loads behind an explicit flag.
 *
 * The authoring bridge reuses the mature capabilities as-is: the structured
 * checkpoint recorder (procedure/recovery), the generic `record.*` demonstration
 * flow, and the existing Annotator Canvas session. This module only observes
 * real action outcomes and forwards them to the product controller; it never
 * re-implements an editor or fakes authoring state.
 */
import { MSG } from '../shared/protocol.js';
import type { Action } from '@rpa/shared/action';
import { button, el, muted, sectionTitle } from "@rpa/ex-workbench/ui";
import {
    mountProductUI,
    type ProductUIHandle,
    type WorkbenchAutomationRun,
    type WorkbenchDeveloperSelection,
} from "@rpa/ex-workbench/shell";
import { workbenchPages } from '../workbenchPages.js';
import {getBrowserRpaLanguageService} from '@rpa/ex-workbench/editor';
import {createChromeWorkbenchPresentationStore} from "@rpa/ex-workbench/shell";
import {createChromeWorkbenchKeybindingStore} from "@rpa/ex-workbench/shell";
import {createRuntimeWorkbenchAttachmentStagingStore} from '../shared/workbench_attachment_staging.js';
import type {RpaLanguageService} from "@rpa/ex-workbench/contracts";
import type { BusinessArea } from "@rpa/ex-workbench/contracts";
import { createProductMessageClient, productReplyFromAction, type BackendTaskDiagnostics, type ProductBackendClient, type WorkbenchBackendClient } from '../shared/product_transport.js';
import {ProductFaultError, productFailed, productFault, productSucceeded} from '@rpa/shared/product';
import {
    browserContentCommandAuthority,
    guardContentProductClient,
    isReadOnlyAuthoringAction,
    requireContentCommandAuthority,
    type ContentCommandAuthority,
} from './product_authority.js';
import {createWorkbenchProgramDocuments} from './workbench_program_documents.js';
import {createWorkbenchDocuments} from './workbench_documents.js';
import type {CheckpointRecorderUIHandle, CheckpointRecorderUIOptions} from './panels/checkpoint/controller.js';
import {
    createProductController,
    type AuthoringActionNotice,
    type ProductAuthoringBridge,
    type ProductControllerHandle,
    type StructuredTeachSnapshot,
} from './product_controller.js';

export type ProductMountOptions = {
    workspaceName: string;
    now?: () => number;
    /** Action dispatcher used for real authoring actions (`record.*`,
     *  `checkpoint.record.*`) against the current tab's workspace. */
    dispatchAction: (type: string, payload?: Record<string, unknown>) => Promise<unknown>;
    /** Opens the existing Annotator Canvas session; resolves true only when the
     *  canvas really opened. */
    openAnnotator?: (profileName?: string) => Promise<boolean> | boolean;
    closeAnnotator?: () => void;
    /** Entity-rule preview through the existing annotator session controller. */
    previewCheckpointEntityRule?: (selection: {
        profileName: string;
        businessTag: string;
        entityKind: 'form' | 'table' | 'dialog' | 'list' | 'panel' | 'toolbar' | 'kv';
    } | null) => void | Promise<void>;
    /** Injectable for tests; defaults to the real shell mount + message client. */
    mountProductUIImpl?: typeof mountProductUI;
    /** Checkpoint recorder mount; supplied by the product bundle entry, faked
     *  in tests. */
    mountCheckpointRecorderImpl: (options: CheckpointRecorderUIOptions) => CheckpointRecorderUIHandle;
    client?: ProductBackendClient;
    languageService?: Promise<RpaLanguageService>;
    /** Test-only command-authority seam. Production derives authority from the
     * currently dispatching DOM event's isTrusted provenance. */
    isUserActivationActive?: () => boolean;
};

export type ProductMountHandle = {
    refresh: () => Promise<void>;
    onPageChanged: () => void;
    setWorkspace: (workspaceName: string) => void;
    unmount: () => void;
    /** Forwards one observed authoring action outcome (recorder/annotator) to
     *  the product controller projection. */
    noteAuthoringAction: (notice: AuthoringActionNotice) => void;
    /** Raw Action adapter used by the non-module content entry. ProductFault
     *  normalization stays in this module rather than being duplicated there. */
    noteAuthoringActionReply: (type: string, payload: Record<string, unknown> | undefined, reply?: unknown) => void;
    /** Truthful annotator canvas open/close signal. */
    noteAnnotateCanvas: (open: boolean) => void;
    /** Compatibility seam for the Workbench UI; no UI is implemented here. */
    workbench?: WorkbenchBackendClient;
};

const passiveHandle = (): ProductMountHandle => ({
    refresh: () => Promise.resolve(),
    onPageChanged: () => undefined,
    setWorkspace: () => undefined,
    unmount: () => undefined,
    noteAuthoringAction: () => undefined,
    noteAuthoringActionReply: () => undefined,
    noteAnnotateCanvas: () => undefined,
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const asAction = (value: unknown): Action | null =>
    isRecord(value) && typeof value.type === 'string' ? (value as unknown as Action) : null;

const actionSucceeded = (action: Action | null): action is Action =>
    action !== null && !action.type.endsWith('.failed');

const actionPayload = (action: Action | null): Record<string, unknown> | undefined =>
    action && isRecord(action.payload) ? action.payload : undefined;

const authoringFailureFromError = (error: unknown) => productFailed<null>(
    error instanceof ProductFaultError
        ? error.fault
        : productFault({
            code: 'ERR_INTERNAL',
            category: 'internal',
            message: 'The authoring action could not be completed.',
            retryable: false,
            suggestedActions: [],
            owner: 'authoring',
        }),
);

const authoringNoticeFromAction = (
    type: string,
    payload: Record<string, unknown> | undefined,
    rawReply: unknown,
): AuthoringActionNotice => {
    const action = asAction(rawReply);
    if (actionSucceeded(action)) {
        const reply = actionPayload(action);
        return {
            type,
            operation: productSucceeded(null),
            ...(payload ? {payload} : {}),
            ...(reply ? {reply} : {}),
        };
    }
    const projected = productReplyFromAction(action ?? {v: 1, type: `${type}.failed`});
    return {
        type,
        operation: projected.ok
            ? productSucceeded(null)
            : productFailed(projected.error),
        ...(payload ? {payload} : {}),
    };
};

/** Projects the recorder's entity-rule options into the bounded business-area
 *  list (user-visible labels + coarse counts only; the selector stays opaque). */
const businessAreasFrom = (payload: Record<string, unknown>): BusinessArea[] => {
    if (!Array.isArray(payload.entityRules)) {return [];}
    return payload.entityRules.flatMap((item): BusinessArea[] => {
        if (!isRecord(item)
            || typeof item.profileName !== 'string'
            || typeof item.businessTag !== 'string'
            || typeof item.label !== 'string') {return [];}
        const fields = Array.isArray(item.fields) ? item.fields.length : 0;
        const actions = Array.isArray(item.actions) ? item.actions.length : 0;
        const rowActions = Array.isArray(item.rowActions) ? item.rowActions.length : 0;
        return [{
            profileName: item.profileName,
            label: item.label,
            entityCount: fields + actions + rowActions,
            selector: `${item.profileName}\u0000${item.businessTag}`,
        }];
    });
};

const parseStructuredSnapshot = (payload: Record<string, unknown>): StructuredTeachSnapshot | null => {
    const status = payload.status;
    if (status !== 'idle' && status !== 'recording' && status !== 'review') {return null;}
    const kind = payload.kind === 'recovery'
        ? 'recovery' as const
        : payload.kind === 'demonstration'
            ? 'demonstration' as const
            : 'procedure' as const;
    const steps = Array.isArray(payload.steps) ? payload.steps : [];
    const stepSummaries = steps.flatMap((step) =>
        isRecord(step) && typeof step.label === 'string' && step.label ? [step.label] : []);
    const entityRule = isRecord(payload.entityRule) ? payload.entityRule : undefined;
    const selectedSelector = entityRule
        && typeof entityRule.profileName === 'string'
        && typeof entityRule.businessTag === 'string'
        ? `${entityRule.profileName}\u0000${entityRule.businessTag}`
        : undefined;
    return {
        status,
        kind,
        stepCount: typeof payload.stepCount === 'number' ? payload.stepCount : stepSummaries.length,
        stepSummaries,
        businessAreas: businessAreasFrom(payload),
        ...(selectedSelector ? {selectedSelector} : {}),
    };
};

export type BuildAuthoringBridgeResult = ProductAuthoringBridge & {dispose: () => void};

export const buildAuthoringBridge = (
    options: ProductMountOptions,
    notify: (notice: AuthoringActionNotice) => void,
): BuildAuthoringBridgeResult => {
    let recorder: CheckpointRecorderUIHandle | null = null;
    let recorderHost: HTMLElement | null = null;

    const ensureRecorder = (): CheckpointRecorderUIHandle => {
        if (recorder) {return recorder;}
        recorderHost = document.createElement('div');
        recorderHost.id = 'rpa-product-authoring';
        recorderHost.setAttribute('data-rpa-snapshot-ignore', 'true');
        document.documentElement.appendChild(recorderHost);
        const recorderShadow = recorderHost.attachShadow({ mode: 'open' });
        const surface = document.createElement('div');
        recorderShadow.appendChild(surface);
        const launchers = document.createElement('div');
        recorder = options.mountCheckpointRecorderImpl({
            launchers,
            surface,
            sendAction: async (type, payload) => {
                notify({type, operation: {status: 'pending'}, ...(payload ? {payload} : {})});
                try {
                    const rawReply = await options.dispatchAction(type, payload);
                    const reply = asAction(rawReply);
                    notify(authoringNoticeFromAction(type, payload, rawReply));
                    return reply ?? {v: 1, id: '', type: `${type}.failed`};
                } catch (error) {
                    notify({type, operation: authoringFailureFromError(error), ...(payload ? {payload} : {})});
                    throw error;
                }
            },
            ...(options.previewCheckpointEntityRule
                ? {
                    onEntityRulePreview: async (selection) => {
                        await options.previewCheckpointEntityRule?.(selection ?? null);
                    },
                }
                : {}),
        });
        return recorder;
    };

    /** Dispatches one non-recorder authoring action and reports the real
     *  outcome to the controller projection. */
    const dispatchObserved = async (
        type: string,
        payload?: Record<string, unknown>,
    ): Promise<{ok: boolean; payload?: Record<string, unknown>}> => {
        notify({type, operation: {status: 'pending'}, ...(payload ? {payload} : {})});
        try {
            const rawReply = await options.dispatchAction(type, payload ?? {});
            const reply = asAction(rawReply);
            const notice = authoringNoticeFromAction(type, payload, rawReply);
            notify(notice);
            const ok = notice.operation.status === 'succeeded';
            return {ok, ...(ok && actionPayload(reply) ? {payload: actionPayload(reply)} : {})};
        } catch (error) {
            notify({type, operation: authoringFailureFromError(error), ...(payload ? {payload} : {})});
            throw error;
        }
    };

    const dispatchAssetAction = async (type: string, payload: Record<string, unknown>): Promise<boolean> => {
        const reply = asAction(await options.dispatchAction(type, payload));
        if (actionSucceeded(reply)) {return true;}
        const projected = productReplyFromAction(reply ?? {v: 1, type: `${type}.failed`});
        if (!projected.ok) {throw new ProductFaultError(projected.error);}
        return false;
    };

    const readDemonstrationState = async (): Promise<{status: 'idle' | 'recording' | 'review'; stepCount: number} | null> => {
        const reply = asAction(await options.dispatchAction('record.get', {}));
        const payload = actionPayload(reply);
        if (!actionSucceeded(reply) || !payload) {return null;}
        const status = payload.status;
        if (status !== 'idle' && status !== 'recording' && status !== 'review') {return null;}
        const unsaved = isRecord(payload.unsaved) ? payload.unsaved : undefined;
        const stepCount = typeof unsaved?.stepCount === 'number' ? unsaved.stepCount : 0;
        return {status, stepCount};
    };

    return {
        beginStructuredTeach: (kind, selector) => {
            void ensureRecorder().begin(kind, selector);
        },
        stopStructuredTeach: () => {
            void ensureRecorder().stop();
        },
        saveStructuredTeach: async () => await ensureRecorder().save(),
        discardStructuredTeach: () => {
            if (recorder) {void recorder.cancel();}
        },
        readStructuredTeachState: async () => {
            const reply = asAction(await options.dispatchAction('checkpoint.record.get', {}));
            const payload = actionPayload(reply);
            return actionSucceeded(reply) && payload ? parseStructuredSnapshot(payload) : null;
        },
        startDemonstration: () => {
            void dispatchObserved('record.start', {});
        },
        stopDemonstration: () => {
            void dispatchObserved('record.stop', {});
        },
        saveDemonstration: async (recordingName) => {
            const result = await dispatchObserved('record.save', {recordingName});
            return result.ok;
        },
        discardDemonstration: () => {
            void dispatchObserved('record.clear', {});
        },
        readDemonstrationState,
        openAnnotator: async (profileName) => {
            const opened = await options.openAnnotator?.(profileName);
            return opened ?? false;
        },
        closeAnnotator: () => {
            options.closeAnnotator?.();
        },
        endLinkedTeach: () => {
            if (recorder) {void recorder.cancel();}
            void (async () => {
                const snapshot = await readDemonstrationState().catch(() => null);
                if (snapshot?.status === 'recording') {
                    await dispatchObserved('record.stop', {}).catch(() => undefined);
                }
                if (snapshot?.status === 'recording' || snapshot?.status === 'review') {
                    await dispatchObserved('record.clear', {}).catch(() => undefined);
                }
            })();
        },
        runAutomation: async (name) => await dispatchAssetAction('dsl.run', {dslName: name}),
        replayDemonstration: async (name) => await dispatchAssetAction('play.start', {recordingName: name}),
        dispose: () => {
            recorder?.unmount();
            recorder = null;
            recorderHost?.remove();
            recorderHost = null;
        },
    };
};

const renderDeveloperSurface = (
    root: HTMLElement,
    controller: ProductControllerHandle,
    selection: WorkbenchDeveloperSelection,
): void => {
    root.dataset.rpaProductDevSurface = 'true';
    root.append(sectionTitle('Developer mode'));
    root.append(muted('Session, model, context and cache diagnostics live here. Raw prompts, attachments, tool args and Program source stay out of this surface.'));
    const view = controller.getView();
    const task = selection.kind === 'service_run' ? undefined : view.activeTask ?? view.historyDetail;
    const override = task?.devOverride;
    if (override?.model || override?.executionMode) {
        const parts: string[] = [];
        if (override.model) {
            parts.push(`model=${override.model}`);
        }
        if (override.executionMode) {
            parts.push(`mode=${override.executionMode}`);
        }
        root.append(muted(`Dev override active: ${parts.join(' · ')}`));
    }
    const diagnosticsHost = el('div', 'rpa-dev-diagnostics');
    root.append(diagnosticsHost);
    if (selection.kind === 'service_run') {
        diagnosticsHost.append(renderFormalRunDiagnostics(selection.run));
    } else if (!task) {
        diagnosticsHost.append(muted('No active or selected task. Open a Run or History entry to inspect its session diagnostics.'));
    } else if (!controller.taskDiagnostics) {
        diagnosticsHost.append(muted('Session diagnostics are unavailable on this backend.'));
    } else {
        diagnosticsHost.append(muted('Loading session diagnostics…'));
        void controller.taskDiagnostics(task.taskId).then((diagnostics) => {
            if (!diagnosticsHost.isConnected) {return;}
            diagnosticsHost.replaceChildren(renderTaskDiagnostics(diagnostics));
        }).catch(() => {
            if (!diagnosticsHost.isConnected) {return;}
            diagnosticsHost.replaceChildren(muted('Session diagnostics could not be loaded.'));
        });
    }
    const row = document.createElement('div');
    row.className = 'rpa-row';
    row.append(
        button(
            'Enable legacy debug panel',
            () => {
                void (async () => {
                    await chrome.storage.local.set({ rpaProductDevMode: true });
                    location.reload();
                })();
            },
            'ghost',
            { dataAction: 'enable-legacy-debug' },
        ),
    );
    root.append(row);
};

const formatDiagnosticBytes = (bytes: number): string => {
    if (bytes < 1024) {return `${String(bytes)} B`;}
    if (bytes < 1024 * 1024) {return `${(bytes / 1024).toFixed(1)} KiB`;}
    return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
};

const diagnosticValue = (label: string, value: string): HTMLElement => {
    const item = el('div', 'rpa-dev-metric');
    item.append(el('span', 'rpa-dev-metric-label', [label]), el('span', 'rpa-dev-metric-value', [value]));
    return item;
};

const diagnosticSection = (title: string, values: readonly HTMLElement[]): HTMLElement => {
    const section = el('section', 'rpa-dev-section');
    section.append(el('h3', 'rpa-dev-section-title', [title]), el('div', 'rpa-dev-grid', [...values]));
    return section;
};

const renderTaskDiagnostics = (diagnostics: BackendTaskDiagnostics): HTMLElement => {
    const root = el('div', 'rpa-dev-diagnostics-content');
    root.append(diagnosticSection('Session', [
        diagnosticValue('Session', diagnostics.sessionId),
        diagnosticValue('State', diagnostics.state),
        diagnosticValue('Resumable', diagnostics.resumable ? 'yes' : 'no'),
        diagnosticValue('Report', diagnostics.reportAvailable ? 'ready' : 'pending'),
        diagnosticValue('Provider', diagnostics.run.provider),
        diagnosticValue('Model', diagnostics.run.model),
        diagnosticValue('Mode', diagnostics.run.executionMode),
    ]));
    if (diagnostics.context) {
        root.append(diagnosticSection('Context', [
            diagnosticValue('Last', `${formatDiagnosticBytes(diagnostics.context.lastBytes)} · ${String(diagnostics.context.lastChars)} chars`),
            diagnosticValue('Peak', `${formatDiagnosticBytes(diagnostics.context.peakBytes)} · ${String(diagnostics.context.peakChars)} chars`),
            diagnosticValue('Turns', String(diagnostics.context.turns.length)),
            diagnosticValue('Over budget', String(diagnostics.context.exceededBudgetTurns)),
        ]));
        const turnList = el('div', 'rpa-dev-turns');
        for (const turn of diagnostics.context.turns) {
            turnList.append(el('div', `rpa-dev-turn${turn.exceededBudget ? ' rpa-dev-turn--warning' : ''}`, [
                el('span', 'rpa-dev-turn-index', [`#${String(turn.turn)}`]),
                el('span', 'rpa-dev-turn-size', [`${formatDiagnosticBytes(turn.bytes)} · ${String(turn.chars)} chars`]),
                ...(turn.exceededBudget ? [el('span', 'rpa-dev-turn-warning', ['budget exceeded'])] : []),
            ]));
        }
        root.append(turnList);
    }
    if (diagnostics.modelUsage) {
        const usage = diagnostics.modelUsage;
        root.append(diagnosticSection('Model / cache', [
            diagnosticValue('Requests', String(usage.requests)),
            diagnosticValue('Input', `${String(usage.inputTokens)} tok`),
            diagnosticValue('Output', `${String(usage.outputTokens)} tok`),
            diagnosticValue('Cache read', `${String(usage.cacheReadTokens)} tok`),
            diagnosticValue('Cache write', `${String(usage.cacheWriteTokens)} tok`),
            diagnosticValue('Cache read ratio', `${(usage.promptCacheReadRatio * 100).toFixed(1)}%`),
            diagnosticValue('Total', `${String(usage.totalTokens)} tok`),
            diagnosticValue('Cost', `$${usage.costUsd.toFixed(6)}`),
        ]));
    }
    if (diagnostics.toolMetrics) {
        const metrics = diagnostics.toolMetrics;
        root.append(diagnosticSection('Agent activity', [
            diagnosticValue('Turns', String(metrics.turns)),
            diagnosticValue('Tools', String(metrics.toolCalls)),
            diagnosticValue('Read', String(metrics.readCalls)),
            diagnosticValue('Control', String(metrics.controlCalls)),
            diagnosticValue('Effect', String(metrics.effectCalls)),
            diagnosticValue('Failed tools', String(metrics.failedToolCalls)),
            diagnosticValue('Post-error effects', String(metrics.postErrorEffectCalls)),
            diagnosticValue('Rewind', String(metrics.repair.rewindCalls)),
            diagnosticValue('Rollback', String(metrics.repair.rollbackCalls)),
            diagnosticValue('Patch', String(metrics.repair.patchCalls)),
            diagnosticValue('Recompute', String(metrics.repair.recomputeCalls)),
            diagnosticValue('Refresh', String(metrics.repair.refreshCalls)),
        ]));
    }
    if (!diagnostics.context && !diagnostics.modelUsage && !diagnostics.toolMetrics) {
        root.append(muted('Detailed accounting becomes available when the Agent run report is ready.'));
    }
    return root;
};

const renderFormalRunDiagnostics = (run: WorkbenchAutomationRun): HTMLElement => {
    const root = el('div', 'rpa-dev-diagnostics-content');
    root.append(diagnosticSection('Formal Run', [
        diagnosticValue('Run', run.runId),
        diagnosticValue('Automation', run.automation.name ?? run.automation.id),
        diagnosticValue('Revision', run.automation.revision),
        diagnosticValue('State', run.status),
        diagnosticValue('Started', new Date(run.startedAt).toISOString()),
        ...(run.endedAt === undefined ? [] : [diagnosticValue('Ended', new Date(run.endedAt).toISOString())]),
        ...(run.location === undefined ? [] : [diagnosticValue('Location', run.location)]),
        ...(run.progress === undefined ? [] : [diagnosticValue(
            'Progress',
            run.progress.total === undefined
                ? String(run.progress.completed)
                : `${String(run.progress.completed)} / ${String(run.progress.total)}`,
        )]),
    ]));
    if (run.failure) {
        root.append(diagnosticSection('Failure', [
            diagnosticValue('Code', run.failure.code),
            diagnosticValue('Message', run.failure.message),
        ]));
    }
    root.append(muted('Session, context and cache accounting are not available for Formal Runs on this surface.'));
    return root;
};

export const mountProductFromContent = (options: ProductMountOptions): ProductMountHandle => {
    const existing = document.getElementById('rpa-product-panel');
    if (existing) {
        return passiveHandle();
    }
    const mountProductUIImpl = options.mountProductUIImpl ?? mountProductUI;
    const authority: ContentCommandAuthority = options.isUserActivationActive
        ? {isActive: options.isUserActivationActive}
        : browserContentCommandAuthority();
    const rawClient = options.client ?? createProductMessageClient();
    const client = guardContentProductClient(rawClient, authority);
    let controllerRef: ProductControllerHandle | null = null;
    const notify = (notice: AuthoringActionNotice): void => {
        controllerRef?.noteAuthoringAction(notice);
    };
    const bridgeOptions: ProductMountOptions = {
        ...options,
        dispatchAction: async (type, payload) => {
            if (!isReadOnlyAuthoringAction(type)) {requireContentCommandAuthority(authority);}
            return await options.dispatchAction(type, payload);
        },
        ...(options.openAnnotator ? {
            openAnnotator: async (profileName?: string) => {
                requireContentCommandAuthority(authority);
                return await options.openAnnotator?.(profileName) ?? false;
            },
        } : {}),
        ...(options.closeAnnotator ? {
            closeAnnotator: () => {
                requireContentCommandAuthority(authority);
                options.closeAnnotator?.();
            },
        } : {}),
    };
    const bridge = buildAuthoringBridge(bridgeOptions, notify);
    const languageService = options.languageService
        ?? (typeof chrome !== 'undefined'
            ? getBrowserRpaLanguageService()
            : undefined);
    const modelStatus = client.modelStatus?.bind(client);

    type WorkspaceMount = {
        controller: ProductControllerHandle;
        uiHandle: ProductUIHandle;
        unsubscribe: () => void;
        disposed: boolean;
    };

    let unmounted = false;
    let current: WorkspaceMount | null = null;
    let currentWorkspace: string | null = null;

    // Workspace identity boundary: the controller, shell UI and stores are all
    // workspace-scoped. Rebinding destroys them and mounts a fresh workspace;
    // late responses from the old workspace die with their disposed mount.
    const mountWorkspace = (workspaceName: string): void => {
        const controller = createProductController({
            client,
            workspace: workspaceName,
            now: options.now,
            authoring: bridge,
            openModelSettings: () => {
                requireContentCommandAuthority(authority);
                void chrome.runtime.sendMessage({type: MSG.OPEN_MODEL_SETTINGS});
            },
            openInteractionConfirmation: () => {
                requireContentCommandAuthority(authority);
                void chrome.runtime.sendMessage({type: MSG.OPEN_INTERACTION_CONFIRMATION});
            },
        });
        controllerRef = controller;
        const workbenchDocuments = controller.workbench ? createWorkbenchDocuments(controller.workbench) : undefined;
        const uiHandle: ProductUIHandle = mountProductUIImpl({
            view: controller.getView(),
            commands: controller.commands,
            pages: workbenchPages,
            ...(controller.workbench ? {programDocuments: createWorkbenchProgramDocuments(controller.workbench)} : {}),
            ...(workbenchDocuments ? {workbenchDocuments} : {}),
            presentation: createChromeWorkbenchPresentationStore(workspaceName),
            attachmentStaging: createRuntimeWorkbenchAttachmentStagingStore(workspaceName),
            keybindings: createChromeWorkbenchKeybindingStore(),
            onWorkbenchActivityChange: (active) => {controller.noteWorkbenchActivity(active);},
            pageContextLabel: document.title.trim() || location.hostname,
            ...(languageService ? {languageService} : {}),
            ...(modelStatus ? {
                modelSettings: {
                    read: async () => await modelStatus(),
                },
            } : {}),
            now: options.now,
            renderDeveloperSurface: (root, selection) => {
                renderDeveloperSurface(root, controller, selection);
            },
        });
        const mount: WorkspaceMount = {controller, uiHandle, unsubscribe: () => undefined, disposed: false};
        let snapshotInFlight = false;
        let snapshotPending = false;
        const refreshWorkbench = (): void => {
            if (mount.disposed || !workbenchDocuments) {return;}
            if (snapshotInFlight) {
                snapshotPending = true;
                return;
            }
            snapshotInFlight = true;
            void workbenchDocuments.snapshot().then((snapshot) => {
                if (!mount.disposed) {uiHandle.setWorkbenchSnapshot(snapshot);}
            }).catch(() => undefined).finally(() => {
                snapshotInFlight = false;
                if (snapshotPending && !mount.disposed) {
                    snapshotPending = false;
                    refreshWorkbench();
                }
            });
        };
        mount.unsubscribe = controller.subscribe((view) => {
            uiHandle.setView(view);
            refreshWorkbench();
        });
        controller.start();
        current = mount;
        currentWorkspace = workspaceName;
    };

    const teardownWorkspace = (): void => {
        const mount = current;
        if (!mount) {return;}
        current = null;
        mount.disposed = true;
        mount.unsubscribe();
        mount.controller.stop();
        mount.uiHandle.unmount();
    };

    mountWorkspace(options.workspaceName);

    return {
        refresh: async () => {
            if (unmounted) {
                return;
            }
            await current?.controller.refresh();
        },
        onPageChanged: () => {
            if (unmounted) {
                return;
            }
            void current?.controller.refresh();
        },
        setWorkspace: (workspaceName) => {
            if (unmounted || workspaceName === currentWorkspace) {
                return;
            }
            teardownWorkspace();
            mountWorkspace(workspaceName);
        },
        noteAuthoringAction: (notice) => {
            if (!unmounted) {current?.controller.noteAuthoringAction(notice);}
        },
        noteAuthoringActionReply: (type, payload, reply) => {
            if (unmounted) {return;}
            current?.controller.noteAuthoringAction(
                reply === undefined
                    ? {type, operation: {status: 'pending'}, ...(payload ? {payload} : {})}
                    : authoringNoticeFromAction(type, payload, reply),
            );
        },
        noteAnnotateCanvas: (open) => {
            if (!unmounted) {current?.controller.noteAnnotateCanvas(open);}
        },
        get workbench() {
            return current?.controller.workbench;
        },
        unmount: () => {
            if (unmounted) {
                return;
            }
            unmounted = true;
            teardownWorkspace();
            bridge.dispose();
            authority.dispose?.();
        },
    };
};
