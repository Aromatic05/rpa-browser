import crypto from 'node:crypto';
import {replyAction, ActionError, ERROR_CODES, type Action} from '@rpa/shared/action';
import type {WorkspaceActivityCoordinator} from '@rpa/shared/activity';
import type {ExecutorActionResult} from '@rpa/executor/context';
import {isWorkspaceRecordingEnabled, type RecordingState} from '@rpa/authoring/recording';
import {recordTabActivated, recordTabClosed, recordTabCreated} from '@rpa/authoring/recording';
import type {Workspace} from './contracts';

const now = () => Date.now();

export type TabsControl = {
    handle: (action: Action, workspace: Workspace) => Promise<ExecutorActionResult>;
};

const requireTabName = (payload: Record<string, unknown>): string => {
    const tabName = typeof payload.tabName === 'string' ? payload.tabName.trim() : '';
    if (!tabName) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'tabName is required');
    }
    return tabName;
};

export const createTabsControl = (deps: {
    recordingState: RecordingState;
    navDedupeWindowMs: number;
    activity: WorkspaceActivityCoordinator;
}): TabsControl => ({
    handle: async (action, workspace) => {
        const payload = (action.payload ?? {}) as Record<string, unknown>;
        const shouldRecordLifecycle = () => {
            const current = deps.activity.read().activity;
            const recording = current?.phase === 'recording'
                && (current.kind === 'recording'
                    || current.kind === 'teach'
                    || (current.kind === 'agent' && current.humanControl === 'teach'));
            return recording && isWorkspaceRecordingEnabled(deps.recordingState, workspace.name);
        };
        const closeViaLifecycle = async (tabName: string, source: string, at?: number) => {
            const closingTab = workspace.tabs.getTab(tabName);
            await workspace.tabs.closeTab(tabName);
            if (shouldRecordLifecycle()) {
                recordTabClosed(deps.recordingState, {
                    workspaceName: workspace.name,
                    tabName,
                    urlAtRecord: closingTab?.url || '',
                    at,
                    navDedupeWindowMs: deps.navDedupeWindowMs,
                });
            }
            return replyAction(action, { workspaceName: workspace.name, tabName, source, reportedAt: at });
        };

        switch (action.type) {
            case 'tab.list': {
                const active = workspace.tabs.getActiveTab()?.name;
                return {
                    reply: replyAction(action, {
                        workspaceName: workspace.name,
                        tabs: workspace.tabs.listTabs().map((tab) => ({
                            tabName: tab.name,
                            tabId: tab.tabId,
                            binding: tab.binding,
                            url: tab.url,
                            title: tab.title,
                            active: active === tab.name,
                            createdAt: tab.createdAt,
                            updatedAt: tab.updatedAt,
                        })),
                    }),
                    events: [],
                };
            }

            case 'tab.setActive': {
                const tabName = requireTabName(payload);
                const source = typeof payload.source === 'string' ? payload.source : 'unknown';
                const at = typeof payload.at === 'number' ? payload.at : undefined;
                workspace.tabs.setActiveTab(tabName);
                if (shouldRecordLifecycle()) {
                    const runtimeTab = workspace.tabs.getTab(tabName);
                    recordTabActivated(deps.recordingState, {
                        workspaceName: workspace.name,
                        tabName,
                        urlAtRecord: runtimeTab?.url || '',
                        at,
                        navDedupeWindowMs: deps.navDedupeWindowMs,
                    });
                }
                return { reply: replyAction(action, { workspaceName: workspace.name, tabName, source, reportedAt: at }), events: [] };
            }

            case 'tab.opened': {
                const chromeTabNo = typeof payload.chromeTabNo === 'number' ? payload.chromeTabNo : null;
                const windowId = typeof payload.windowId === 'number' ? payload.windowId : null;
                const source = typeof payload.source === 'string' ? payload.source : 'unknown';
                const urlHint = typeof payload.urlHint === 'string' ? payload.urlHint : undefined;
                const openedAt = typeof payload.openedAt === 'number' ? payload.openedAt : undefined;

                const requestedCreateId = typeof payload.createId === 'string' ? payload.createId.trim() : '';
                const tabName = requestedCreateId || crypto.randomUUID();
                workspace.browser.pageRegistry.createPendingBindingClaim({
                    bindingName: tabName,
                    source,
                    url: urlHint,
                    createdAt: openedAt,
                });
                return { reply: replyAction(action, { workspaceName: workspace.name, tabName, chromeTabNo, windowId, source, openedAt }, 'tab.bind'), events: [] };
            }

            case 'tab.report': {
                const tabName = typeof payload.tabName === 'string' ? payload.tabName : '';
                const source = typeof payload.source === 'string' ? payload.source : 'unknown';
                const url = typeof payload.url === 'string' ? payload.url : undefined;
                const title = typeof payload.title === 'string' ? payload.title : undefined;
                const at = typeof payload.at === 'number' ? payload.at : undefined;
                if (!tabName || !workspace.tabs.hasTab(tabName)) {
                    return { reply: replyAction(action, { source, reportedUrl: url, reportedTitle: title, reportedAt: at, stale: true }), events: [] };
                }
                workspace.tabs.reportTab(tabName, { url, title, at });
                return { reply: replyAction(action, { workspaceName: workspace.name, tabName, source, reportedUrl: url, reportedTitle: title, reportedAt: at }), events: [] };
            }

            case 'tab.bound': {
                const tabName = typeof payload.tabName === 'string' ? payload.tabName.trim() : '';
                const chromeTabNo = typeof payload.chromeTabNo === 'number' ? payload.chromeTabNo : null;
                const windowId = typeof payload.windowId === 'number' ? payload.windowId : null;
                const boundAt = typeof payload.boundAt === 'number' ? payload.boundAt : undefined;
                const url = typeof payload.url === 'string' ? payload.url : '';
                if (!tabName) {
                    throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'tabName is required');
                }
                if (!workspace.tabs.hasTab(tabName)) {
                    const at = boundAt ?? now();
                    workspace.tabs.createTab({ tabName, at });
                    if (shouldRecordLifecycle()) {
                        recordTabCreated(deps.recordingState, {
                            workspaceName: workspace.name,
                            tabName,
                            urlAtRecord: url,
                            at,
                            navDedupeWindowMs: deps.navDedupeWindowMs,
                        });
                    }
                } else {
                    workspace.tabs.updateTab(tabName, { updatedAt: boundAt });
                }
                await workspace.browser.pageRegistry.claimPendingBinding(tabName);
                return { reply: replyAction(action, { workspaceName: workspace.name, tabName, chromeTabNo, windowId, reportedAt: boundAt }), events: [] };
            }

            case 'tab.closed': {
                const tabName = typeof payload.tabName === 'string' ? payload.tabName : '';
                const source = typeof payload.source === 'string' ? payload.source : 'unknown';
                const at = typeof payload.at === 'number' ? payload.at : undefined;
                if (!tabName) {
                    return { reply: replyAction(action, { source, reportedAt: at }), events: [] };
                }
                return { reply: await closeViaLifecycle(tabName, source, at), events: [] };
            }

            case 'tab.ping': {
                const tabName = typeof payload.tabName === 'string' ? payload.tabName : '';
                const source = typeof payload.source === 'string' ? payload.source : 'unknown';
                const url = typeof payload.url === 'string' ? payload.url : undefined;
                const title = typeof payload.title === 'string' ? payload.title : undefined;
                const at = typeof payload.at === 'number' ? payload.at : undefined;
                if (!tabName || !workspace.tabs.hasTab(tabName)) {
                    return { reply: replyAction(action, { source, reportedAt: at, stale: true }), events: [] };
                }
                workspace.tabs.pingTab(tabName, { url, title, at });
                return { reply: replyAction(action, { workspaceName: workspace.name, tabName, source, reportedUrl: url, reportedTitle: title, reportedAt: at }), events: [] };
            }

            case 'tab.reassigned': {
                const tabName = requireTabName(payload);
                const source = typeof payload.source === 'string' ? payload.source : 'unknown';
                const at = typeof payload.at === 'number' ? payload.at : undefined;
                workspace.tabs.reassignTab(tabName, { at });
                return {
                    reply: replyAction(action, {
                        workspaceName: workspace.name,
                        tabName,
                        source,
                        reportedAt: at,
                    }),
                    events: [],
                };
            }

            case 'tab.activated': {
                const tabName = requireTabName(payload);
                const source = typeof payload.source === 'string' ? payload.source : 'unknown';
                const url = typeof payload.url === 'string' ? payload.url : '';
                const at = typeof payload.at === 'number' ? payload.at : undefined;
                if (workspace.state === 'playing') {
                    return {
                        reply: replyAction(action, {
                            workspaceName: workspace.name,
                            tabName,
                            source,
                            reportedAt: at,
                            ignored: 'replay-owned',
                        }),
                        events: [],
                    };
                }
                workspace.tabs.setActiveTab(tabName);
                // Tab layer does not update URL; content-script facts are the
                // source of truth.  updateTab({url}) is intentionally absent here.
                if (shouldRecordLifecycle()) {
                    const runtimeTab = workspace.tabs.getTab(tabName);
                    recordTabActivated(deps.recordingState, {
                        workspaceName: workspace.name,
                        tabName,
                        urlAtRecord: runtimeTab?.url || url,
                        at,
                        navDedupeWindowMs: deps.navDedupeWindowMs,
                    });
                }
                return { reply: replyAction(action, { workspaceName: workspace.name, tabName, source, reportedAt: at }), events: [] };
            }

            default:
                throw new ActionError(ERROR_CODES.ERR_UNSUPPORTED, `unsupported tab action: ${action.type}`);
        }
    },
});
