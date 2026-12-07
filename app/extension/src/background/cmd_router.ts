import { createLogger, type Logger } from '../shared/logger.js';
import type { Action } from '@rpa/shared/action';
import { ACTION_TYPES } from '@rpa/shared/action';
import {productFault} from '@rpa/shared/product';
import { MSG } from '../shared/protocol.js';
import type {ActionClient} from '@rpa/shared/client';
import {
    productReplyFromAction,
    type ProductRequestEnvelope,
} from '../shared/product_transport.js';
import { createRouterState, type RouterState } from './state.js';
import { createLifecycleRuntime } from './life.js';
import { dispatchActionRequest } from '../actions/dispatcher.js';
import { projectInboundAction } from './projection.js';
import {
    createIndexedDbWorkbenchAttachmentStagingRepository,
    type WorkbenchAttachmentStagingRepository,
} from './workbench_attachment_staging.js';
import type {WorkbenchChatAttachmentPayload} from '@rpa/ex-workbench/shell';

export type CmdRouterOptions = {
    actionClient: ActionClient;
    sessionWorkspaceName: string;
    onRefresh: () => void;
    logger?: Logger;
    attachmentStaging?: WorkbenchAttachmentStagingRepository;
};


type LifecycleRuntime = ReturnType<typeof createLifecycleRuntime>;

export type CmdRouter = {
    handleInboundAction: (action: Action) => void;
    handleTabClose: (action: Action) => Promise<void>;
    resolveActionTargetTabName: (action: Action) => number | null;
    handleMessage: (
        message: unknown,
        sender: chrome.runtime.MessageSender,
        sendResponse: (payload?: unknown) => void,
    ) => true | undefined;
    onActivated: (info: chrome.tabs.TabActiveInfo) => void;
    onRemoved: LifecycleRuntime['onRemoved'];
    onUpdated: (chromeTabNo: number, changeInfo: chrome.tabs.TabChangeInfo, tab?: chrome.tabs.Tab) => void;
    onCreated: (tab: chrome.tabs.Tab) => void;
    onAttached: LifecycleRuntime['onAttached'];
    onFocusChanged: LifecycleRuntime['onFocusChanged'];
    onWindowRemoved: LifecycleRuntime['onWindowRemoved'];
    onStartup: LifecycleRuntime['onStartup'];
    onInstalled: LifecycleRuntime['onInstalled'];
    bootstrapState: () => Promise<void>;
    snapshotState: RouterState['snapshot'];
    restoreState: RouterState['restore'];
};

type TypedRuntimeMessage = {
    type: string;
    tabName?: string;
    url?: string;
    action?: unknown;
    operation?: unknown;
    key?: unknown;
    value?: unknown;
    request?: unknown;
    workspaceName?: unknown;
    stageId?: unknown;
    attachment?: unknown;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;

const asAttachmentPayload = (value: unknown): WorkbenchChatAttachmentPayload | null => {
    if (!isRecord(value)
        || typeof value.attachmentId !== 'string'
        || typeof value.name !== 'string'
        || typeof value.mediaType !== 'string'
        || typeof value.size !== 'number'
        || !Number.isFinite(value.size)
        || value.size < 0) {return null;}
    if (value.kind === 'text' && typeof value.text === 'string') {return value as WorkbenchChatAttachmentPayload;}
    if (value.kind === 'image' && typeof value.data === 'string') {return value as WorkbenchChatAttachmentPayload;}
    return null;
};

const WORKSPACE_SCOPED_ACTION_PREFIXES = [
    'tab.',
    'record.',
    'play.',
    'dsl.',
    'checkpoint.',
    'entity_rules.',
    'task.run.',
];

const shouldAttachWorkspaceFromSender = (action: Record<string, unknown>): boolean => {
    const actionType = action.type;
    return typeof actionType === 'string'
        && WORKSPACE_SCOPED_ACTION_PREFIXES.some((prefix) => actionType.startsWith(prefix));
};

const shouldRefreshAfterContentAction = (action: Record<string, unknown>): boolean => {
    const actionType = action.type;
    return typeof actionType === 'string'
        && actionType === ACTION_TYPES.RECORD_SAVE;
};

export const createCmdRouter = (options: CmdRouterOptions): CmdRouter => {
    const log = options.logger ?? createLogger('sw');
    const state = createRouterState(log);
    const attachmentStaging = options.attachmentStaging ?? createIndexedDbWorkbenchAttachmentStagingRepository();

    const sendAction = async (action: Action): Promise<Action> => await options.actionClient.sendAction(action);

    const life = createLifecycleRuntime({
        state,
        sendAction,
        sessionWorkspaceName: options.sessionWorkspaceName,
        onRefresh: options.onRefresh,
    });
    const commandCreatedTabs = new Set<number>();
    let pendingCommandOpenCount = 0;

    const resolveActionTargetTabName = (action: Action) => {
        if (action.workspaceName && action.workspaceName !== options.sessionWorkspaceName) {return null;}
        const activeChromeTabNo = state.getActiveChromeTabNo();
        return typeof activeChromeTabNo === 'number' ? activeChromeTabNo : null;
    };

    const handleInboundAction = (action: Action) => {
        projectInboundAction(action, state, options.onRefresh);
        if (action.type === ACTION_TYPES.TAB_OPEN) {
            void handleTabOpen(action);
        }
        if (action.type === ACTION_TYPES.TAB_BIND) {
            void life.handleBindCommand(action);
        }
        if (action.type === ACTION_TYPES.TAB_SET_ACTIVE) {
            void handleTabSetActive(action);
        }
        if (action.type === ACTION_TYPES.TAB_CLOSE) {
            void handleTabClose(action);
        }
    };

    const handleTabOpen = async (action: Action) => {
        const payload = (action.payload ?? {}) as Record<string, unknown>;
        const createId = typeof payload.createId === 'string' ? payload.createId.trim() : '';
        const startUrl = typeof payload.startUrl === 'string' && payload.startUrl.trim()
            ? payload.startUrl.trim()
            : 'about:blank';
        pendingCommandOpenCount += 1;
        try {
            const created = await chrome.tabs.create({ url: startUrl, active: true });
            if (typeof created.id === 'number' && typeof created.windowId === 'number') {
                commandCreatedTabs.add(created.id);
                try {
                    await life.ensureOpenedAndBound(created.id, created.windowId, { createId });
                } finally {
                    commandCreatedTabs.delete(created.id);
                }
            }
        } finally {
            pendingCommandOpenCount = Math.max(0, pendingCommandOpenCount - 1);
        }
    };

    const handleTabClose = async (action: Action) => {
        const payload = (action.payload ?? {}) as Record<string, unknown>;
        const tabName = typeof payload.tabName === 'string' ? payload.tabName.trim() : '';
        if (!tabName) {return;}
        const workspaceName = action.workspaceName ?? options.sessionWorkspaceName;
        const chromeTabNo = state.findChromeTabNoByWorkspaceTab(workspaceName, tabName);
        if (typeof chromeTabNo !== 'number') {return;}
        await chrome.tabs.remove(chromeTabNo);
    };

    const handleTabSetActive = async (action: Action) => {
        const payload = (action.payload ?? {}) as Record<string, unknown>;
        const tabName = typeof payload.tabName === 'string' ? payload.tabName.trim() : '';
        if (!tabName) {return;}
        await life.activateTabByName(tabName, action.workspaceName ?? options.sessionWorkspaceName);
    };

    const bootstrapState = async () => {
        await life.bindExistingTabs();
    };

    const handleMessage = (message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (payload?: unknown) => void) => {
        if (isRecord(message) && message.type === 'rpa.excel.pending' && sender.id === chrome.runtime.id && sender.tab?.id !== undefined) {
            const key = 'rpa.excel.pending.' + String(sender.tab.id);
            const operation = message.operation;
            const job = operation === 'clear'
                ? chrome.storage.session.remove(key)
                : operation === 'save' && typeof message.value === 'string'
                    ? chrome.storage.session.set({[key]: message.value})
                    : chrome.storage.session.get(key).then((record) => record[key] as unknown);
            void job.then((value) => {sendResponse({ok: true, value});}).catch(() => {sendResponse({ok: false});});
            return true;
        }
        if (!isRecord(message) || typeof message.type !== 'string') {return;}
        const typedMessage = message as TypedRuntimeMessage;

        if (typedMessage.type === MSG.OPEN_MODEL_SETTINGS) {
            (async () => {
                const url = chrome.runtime.getURL('newtab.html?rpaModelSettings=1');
                await chrome.tabs.create({url, active: true});
                sendResponse({ok: true});
            })().catch((error: unknown) => {
                sendResponse({ok: false, error: error instanceof Error ? error.message : String(error)});
            });
            return true;
        }

        if (typedMessage.type === MSG.OPEN_INTERACTION_CONFIRMATION) {
            (async () => {
                const url = chrome.runtime.getURL('newtab.html?rpaInteractionConfirmation=1');
                await chrome.tabs.create({url, active: true});
                sendResponse({ok: true});
            })().catch((error: unknown) => {
                sendResponse({ok: false, error: error instanceof Error ? error.message : String(error)});
            });
            return true;
        }

        if (typedMessage.type === MSG.WORKBENCH_ATTACHMENT_STAGING) {
            const workspaceName = typeof typedMessage.workspaceName === 'string' ? typedMessage.workspaceName.trim() : '';
            if (!workspaceName || workspaceName !== options.sessionWorkspaceName) {
                sendResponse({ok: false, error: 'attachment staging workspace mismatch'});
                return;
            }
            const operation = typedMessage.operation;
            (async () => {
                if (operation === 'stage') {
                    const attachment = asAttachmentPayload(typedMessage.attachment);
                    if (!attachment) {sendResponse({ok: false, error: 'invalid attachment payload'}); return;}
                    const stageId = await attachmentStaging.stage(workspaceName, attachment);
                    sendResponse({ok: true, data: {stageId}});
                    return;
                }
                const stageId = typeof typedMessage.stageId === 'string' ? typedMessage.stageId.trim() : '';
                if (!stageId) {sendResponse({ok: false, error: 'attachment stage id is required'}); return;}
                if (operation === 'resolve') {
                    const attachment = await attachmentStaging.resolve(workspaceName, stageId);
                    if (!attachment) {sendResponse({ok: false, error: 'staged attachment not found'}); return;}
                    sendResponse({ok: true, data: attachment});
                    return;
                }
                if (operation === 'release') {
                    await attachmentStaging.release(workspaceName, stageId);
                    sendResponse({ok: true, data: null});
                    return;
                }
                sendResponse({ok: false, error: 'unsupported attachment staging operation'});
            })().catch((error: unknown) => {
                sendResponse({ok: false, error: error instanceof Error ? error.message : String(error)});
            });
            return true;
        }

        if (typedMessage.type === MSG.ANNOTATOR_SESSION_STORAGE) {
            const key = typeof typedMessage.key === 'string' ? typedMessage.key : '';
            const operation = typedMessage.operation;
            if (!key.startsWith('rpa.entity_rules.annotator.draft:')) {
                sendResponse({ok: false, error: 'invalid annotator draft key'});
                return;
            }
            (async () => {
                if (operation === 'get') {
                    const stored = await chrome.storage.session.get(key);
                    const storedValue: unknown = stored[key];
                    sendResponse({ok: true, value: storedValue ?? null});
                    return;
                }
                if (operation === 'set') {
                    await chrome.storage.session.set({[key]: typedMessage.value});
                    sendResponse({ok: true});
                    return;
                }
                if (operation === 'remove') {
                    await chrome.storage.session.remove(key);
                    sendResponse({ok: true});
                    return;
                }
                sendResponse({ok: false, error: 'unsupported annotator storage operation'});
            })().catch((error: unknown) => {
                sendResponse({ok: false, error: error instanceof Error ? error.message : String(error)});
            });
            return true;
        }

        if (typedMessage.type === MSG.HELLO) {
            const chromeTabNo = sender.tab?.id;
            if (typeof chromeTabNo !== 'number') {
                sendResponse({ ok: false, error: 'sender tab unavailable' });
                return;
            }
            const windowId = typeof sender.tab?.windowId === 'number' ? sender.tab.windowId : undefined;
            const url = typeof typedMessage.url === 'string' ? typedMessage.url : sender.tab?.url ?? '';
            (async () => {
                let bindingName = state.getTabState(chromeTabNo)?.bindingName.trim() ?? '';
                if (!bindingName) {
                    const preferredBindingName = typeof typedMessage.tabName === 'string' ? typedMessage.tabName.trim() : '';
                    const inflight = life.getOpenedAndBoundInflight(chromeTabNo);
                    const ensured = inflight ? await inflight : await life.ensureBoundTabRef(chromeTabNo, windowId, preferredBindingName);
                    bindingName = ensured?.bindingName.trim() ?? '';
                }
                if (bindingName) {
                    state.upsertTab(chromeTabNo, bindingName, url, windowId);
                    const mapped = state.getBindingWorkspaceTab(bindingName);
                    const workspaceName = mapped?.workspaceName ?? options.sessionWorkspaceName;
                    chrome.tabs.sendMessage(chromeTabNo, {
                        type: MSG.SET_TOKEN,
                        tabName: mapped?.tabName ?? bindingName,
                        workspaceName,
                    }, () => {
                        void chrome.runtime.lastError;
                    });
                    sendResponse({ ok: true, tabName: mapped?.tabName ?? bindingName, workspaceName });
                    return;
                }
                sendResponse({ ok: true, tabName: bindingName, workspaceName: options.sessionWorkspaceName });
            })().catch((error: unknown) => {
                sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
            });
            return true;
        }

        if (typedMessage.type === MSG.ENSURE_BOUND_TOKEN) {
            (async () => {
                const chromeTabNo = sender.tab?.id;
                if (typeof chromeTabNo !== 'number') {
                    sendResponse({ ok: false, error: 'sender tab unavailable' });
                    return;
                }

                const tabState = state.getTabState(chromeTabNo);
                const bindingName = tabState?.bindingName;
                if (bindingName) {
                    const mapped = state.getBindingWorkspaceTab(bindingName);
                    if (mapped) {
                        sendResponse({
                            ok: true,
                            bindingName,
                            workspaceName: mapped.workspaceName,
                            tabName: mapped.tabName,
                            windowId: tabState.windowId,
                        });
                        return;
                    }
                }

                const preferredBindingName = typeof typedMessage.tabName === 'string'
                    ? typedMessage.tabName.trim()
                    : '';
                const preferredMapped = preferredBindingName
                    ? state.getBindingWorkspaceTab(preferredBindingName)
                    : null;
                if (preferredMapped) {
                    state.upsertTab(
                        chromeTabNo,
                        preferredBindingName,
                        typedMessage.url ?? sender.tab?.url ?? '',
                        sender.tab?.windowId,
                    );
                    sendResponse({
                        ok: true,
                        bindingName: preferredBindingName,
                        workspaceName: preferredMapped.workspaceName,
                        tabName: preferredMapped.tabName,
                        windowId: sender.tab?.windowId,
                    });
                    return;
                }

                const inflight = life.getOpenedAndBoundInflight(chromeTabNo);
                if (inflight) {
                    const bound = await inflight;
                    if (bound) {
                        sendResponse({
                            ok: true,
                            bindingName: bound.bindingName,
                            workspaceName: bound.workspaceName,
                            tabName: bound.tabName,
                            windowId: bound.windowId,
                        });
                        return;
                    }
                }

                const ensured = await life.ensureBoundTabRef(chromeTabNo, sender.tab?.windowId, preferredBindingName);
                if (ensured) {
                    state.upsertBindingWorkspaceTab(ensured.bindingName, options.sessionWorkspaceName, ensured.tabName);
                    state.upsertTab(chromeTabNo, ensured.bindingName, typedMessage.url ?? ensured.urlHint, ensured.windowId);
                    sendResponse({
                        ok: true,
                        bindingName: ensured.bindingName,
                        workspaceName: ensured.workspaceName,
                        tabName: ensured.tabName,
                        windowId: ensured.windowId,
                    });
                    return;
                }

                if (typeof sender.tab?.windowId === 'number') {
                    const opened = await life.ensureOpenedAndBound(chromeTabNo, sender.tab.windowId);
                    if (opened) {
                        sendResponse({
                            ok: true,
                            bindingName: opened.bindingName,
                            workspaceName: opened.workspaceName,
                            tabName: opened.tabName,
                            windowId: opened.windowId,
                        });
                        return;
                    }
                }

                sendResponse({ ok: false, error: 'not bound' });
            })().catch((error: unknown) => {
                sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
            });
            return true;
        }

        if (typedMessage.type === MSG.PRODUCT) {
            (async () => {
                const request = typedMessage.request as ProductRequestEnvelope | undefined;
                if (!request || typeof request !== 'object' || typeof request.verb !== 'string') {
                    sendResponse({
                        ok: false,
                        error: productFault({
                            code: 'ERR_BAD_ARGS',
                            category: 'precondition',
                            message: 'The product request is not valid.',
                            retryable: false,
                            suggestedActions: [],
                            owner: 'product',
                        }),
                    });
                    return;
                }
                let productRequest: ProductRequestEnvelope = request;
                if ((request.verb === 'startTask'
                    || request.verb === 'chatAppendUser'
                    || request.verb === 'chatEditUser'
                    || request.verb === 'chatRegenerate') && typeof sender.tab?.id === 'number') {
                    const chromeTabNo = sender.tab.id;
                    const windowId = sender.tab.windowId;
                    let bound = await life.ensureBoundTabRef(chromeTabNo, windowId);
                    if (!bound && typeof windowId === 'number') {
                        bound = await life.ensureOpenedAndBound(chromeTabNo, windowId);
                    }
                    if (!bound) {
                        sendResponse({
                            ok: false,
                            error: productFault({
                                code: 'ERR_PAGE_NOT_BOUND',
                                category: 'stale',
                                message: 'The current page is no longer attached to this workspace.',
                                retryable: false,
                                suggestedActions: ['refresh'],
                                owner: 'workspace',
                            }),
                        });
                        return;
                    }
                    productRequest = {...request, tabName: bound.tabName};
                }
                const reply = await options.actionClient.sendAction({
                    v: 1,
                    id: crypto.randomUUID(),
                    type: ACTION_TYPES.AGENT_PRODUCT,
                    workspaceName: options.sessionWorkspaceName,
                    payload: productRequest,
                    at: Date.now(),
                }, request.verb === 'buildPropose'
                    ? {timeoutMs: 120_000}
                    : request.verb === 'planExcel'
                        ? {timeoutMs: 55_000}
                        : undefined);
                sendResponse(productReplyFromAction(reply));
            })().catch((error: unknown) => {
                log.error('product command transport failed', error);
                sendResponse({
                    ok: false,
                    error: productFault({
                        code: 'ERR_TRANSPORT',
                        category: 'transport',
                        message: 'The product service is unavailable.',
                        retryable: true,
                        suggestedActions: ['retry'],
                        owner: 'transport',
                    }),
                });
            });
            return true;
        }

        if (typedMessage.type === MSG.ACTION) {
            (async () => {
                const chromeTabNo = sender.tab?.id;
                const action = typedMessage.action as Record<string, unknown> | null | undefined;
                if (
                    isRecord(action) &&
                    typeof action.type === 'string' &&
                    action.type === ACTION_TYPES.TAB_BOUND
                ) {
                    sendResponse({
                        v: 1,
                        id: crypto.randomUUID(),
                        type: `${ACTION_TYPES.TAB_BOUND}.failed`,
                        replyTo: typeof action.id === 'string' ? action.id : '',
                        payload: { code: 'BAD_REQUEST', message: 'tab.bound from content script is not allowed' },
                        at: Date.now(),
                    } satisfies Action);
                    return;
                }
                if (typeof chromeTabNo === 'number') {
                    const tabState = state.getTabState(chromeTabNo);
                    const bindingName = tabState?.bindingName;
                    if (bindingName && isRecord(action) && ['record.start', 'checkpoint.record.start', 'play.start'].includes(String(action.type))) {
                        await sendAction({v: 1, id: crypto.randomUUID(), type: 'tab.setActive', workspaceName: options.sessionWorkspaceName, payload: {tabName: bindingName, source: 'extension.user-action'}});
                    }
                    if (bindingName && isRecord(action) && shouldAttachWorkspaceFromSender(action)) {
                        const mapped = state.getBindingWorkspaceTab(bindingName);
                        action.workspaceName = mapped?.workspaceName ?? options.sessionWorkspaceName;
                        if (isRecord(action.payload)) {
                            action.payload.tabName = mapped?.tabName ?? bindingName;
                        }
                    }
                }
                const reply = await dispatchActionRequest(typedMessage.action, options.actionClient);
                if (isRecord(action) && shouldRefreshAfterContentAction(action)) {
                    options.onRefresh();
                }
                sendResponse(reply);
            })().catch((error: unknown) => {
                sendResponse({
                    v: 1,
                    id: crypto.randomUUID(),
                    type: 'action.dispatch.failed',
                    payload: { code: 'RUNTIME_ERROR', message: `ACTION dispatch failed: ${error instanceof Error ? error.message : String(error)}` },
                    at: Date.now(),
                } satisfies Action);
            });
            return true;
        }
    };

    return {
        handleInboundAction,
        handleTabClose,
        resolveActionTargetTabName,
        handleMessage,
        onActivated: (info: chrome.tabs.TabActiveInfo) => {
            if (pendingCommandOpenCount > 0) {return;}
            life.onActivated(info);
        },
        onRemoved: life.onRemoved,
        onUpdated: (chromeTabNo: number, changeInfo: chrome.tabs.TabChangeInfo, tab?: chrome.tabs.Tab) => {
            if (pendingCommandOpenCount > 0) {return;}
            if (commandCreatedTabs.has(chromeTabNo)) {return;}
            life.onUpdated(chromeTabNo, changeInfo, tab);
        },
        onCreated: (tab: chrome.tabs.Tab) => {
            if (pendingCommandOpenCount > 0) {return;}
            if (typeof tab.id === 'number' && commandCreatedTabs.has(tab.id)) {return;}
            life.onCreated(tab);
        },
        onAttached: life.onAttached,
        onFocusChanged: life.onFocusChanged,
        onWindowRemoved: life.onWindowRemoved,
        onStartup: life.onStartup,
        onInstalled: life.onInstalled,
        bootstrapState,
        snapshotState: state.snapshot,
        restoreState: state.restore,
    };
};
