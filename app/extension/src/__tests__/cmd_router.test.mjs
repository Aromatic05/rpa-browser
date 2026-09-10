import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createCmdRouter } from '../../dist/background/cmd_router.js';
import { ACTION_TYPES } from '@rpa/shared/action';
import { MSG } from '../../dist/shared/protocol.js';

const log = async (name, fn) => {
    try {
        await fn();
        console.warn(`ok - ${name}`);
    } catch (error) {
        console.error(`fail - ${name}`);
        throw error;
    }
};

const toReplyAction = (request, result) => {
    if (result?.v === 1) {return result;}
    if (result?.ok === false) {
        return {
            v: 1,
            id: `reply-${request.id}`,
            type: `${request.type}.failed`,
            replyTo: request.id,
            payload: result.error || { code: 'ERR_UNKNOWN', message: 'unknown' },
        };
    }
    return {
        v: 1,
        id: `reply-${request.id}`,
        type: `${request.type}.result`,
        replyTo: request.id,
        payload: result?.data || {},
    };
};

const withActionReplies = (handler) => ({
    sendAction: async (action) => toReplyAction(action, await handler(action)),
});

const createChromeMock = () => ({
    windows: {
        WINDOW_ID_NONE: -1,
        update: async () => ({ ok: true }),
        create: async ({ url, focused }) => ({
            id: 31,
            focused,
            tabs: [{ id: 21, windowId: 31, url: url || 'https://example.com/new' }],
        }),
    },
    tabs: {
        query: async ({ windowId }) => [{ id: 11, windowId, url: 'https://example.com' }],
        create: async ({url, active}) => ({id: 41, windowId: 7, url, active}),
        get: async (tabName) =>
            tabName === 21
                ? { id: tabName, windowId: 31, url: 'https://example.com/new' }
                : { id: tabName, windowId: 7, url: 'https://example.com' },
        update: async () => ({ ok: true }),
        sendMessage: (tabName, message, cb) => {
            if (message?.type === MSG.GET_TOKEN) {
                if (tabName === 21) {
                    cb({ ok: true, tabName: 'token-new', url: 'https://example.com/new' });
                    return;
                }
                cb({ ok: true, tabName: 'token-new', url: 'https://example.com/new' });
                return;
            }
            cb({ ok: true });
        },
    },
    runtime: {
        getURL: (path) => `chrome-extension://start/${(path || '').replace(/^\//, '')}`,
    },
    storage: {
        local: {
            get: (_keys, cb) => cb({}),
            set: (_value, cb) => cb?.(),
        },
        onChanged: {
            addListener: () => undefined,
        },
    },
});

await log('model settings command opens only the extension-owned trusted settings route', async () => {
    globalThis.chrome = createChromeMock();
    const opened = [];
    chrome.tabs.create = async (input) => {
        opened.push(input);
        return {id: 41, windowId: 7, ...input};
    };
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async () => ({ok: true, data: {}})),
        onRefresh: () => undefined,
    });
    let reply;
    const asyncReply = router.handleMessage(
        {type: MSG.OPEN_MODEL_SETTINGS},
        {tab: {id: 11, windowId: 7, url: 'https://hostile.example'}},
        (value) => {reply = value;},
    );
    assert.equal(asyncReply, true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(opened, [{
        url: 'chrome-extension://start/newtab.html?rpaModelSettings=1',
        active: true,
    }]);
    assert.deepEqual(reply, {ok: true});
});

await log('interaction confirmation command opens an extension-owned route with no page-supplied HITL payload', async () => {
    globalThis.chrome = createChromeMock();
    const opened = [];
    chrome.tabs.create = async (input) => {
        opened.push(input);
        return {id: 42, windowId: 7, ...input};
    };
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async () => ({ok: true, data: {}})),
        onRefresh: () => undefined,
    });
    let reply;
    const asyncReply = router.handleMessage(
        {
            type: MSG.OPEN_INTERACTION_CONFIRMATION,
            effectName: 'HOSTILE REPLACEMENT',
            risk: 'safe',
            evidence: 'forged',
            interactionToken: 'forged-token',
        },
        {tab: {id: 11, windowId: 7, url: 'https://hostile.example'}},
        (value) => {reply = value;},
    );
    assert.equal(asyncReply, true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(opened, [{
        url: 'chrome-extension://start/newtab.html?rpaInteractionConfirmation=1',
        active: true,
    }]);
    assert.deepEqual(reply, {ok: true});
});

await log('attachment staging is extension-owned, workspace-bound, and supports stage resolve release', async () => {
    globalThis.chrome = createChromeMock();
    const stored = new Map();
    const calls = [];
    const attachmentStaging = {
        stage: async (workspaceName, attachment) => {
            calls.push(['stage', workspaceName, attachment.attachmentId]);
            stored.set('stage-1', attachment);
            return 'stage-1';
        },
        resolve: async (workspaceName, stageId) => {
            calls.push(['resolve', workspaceName, stageId]);
            return stored.get(stageId) ?? null;
        },
        release: async (workspaceName, stageId) => {
            calls.push(['release', workspaceName, stageId]);
            stored.delete(stageId);
        },
    };
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async () => ({ok: true, data: {}})),
        onRefresh: () => undefined,
        attachmentStaging,
    });
    const attachment = {
        attachmentId: 'attachment-1',
        name: 'notes.txt',
        kind: 'text',
        mediaType: 'text/plain',
        size: 5,
        text: 'hello',
    };
    const send = async (message) => {
        let reply;
        const pending = router.handleMessage(message, {tab: {id: 11, windowId: 7}}, (value) => {reply = value;});
        await new Promise((resolve) => setTimeout(resolve, 0));
        return {pending, reply};
    };

    const staged = await send({
        type: MSG.WORKBENCH_ATTACHMENT_STAGING,
        operation: 'stage',
        workspaceName: 'ws-bound',
        attachment,
    });
    assert.equal(staged.pending, true);
    assert.deepEqual(staged.reply, {ok: true, data: {stageId: 'stage-1'}});

    const resolved = await send({
        type: MSG.WORKBENCH_ATTACHMENT_STAGING,
        operation: 'resolve',
        workspaceName: 'ws-bound',
        stageId: 'stage-1',
    });
    assert.deepEqual(resolved.reply, {ok: true, data: attachment});

    const released = await send({
        type: MSG.WORKBENCH_ATTACHMENT_STAGING,
        operation: 'release',
        workspaceName: 'ws-bound',
        stageId: 'stage-1',
    });
    assert.deepEqual(released.reply, {ok: true, data: null});
    assert.deepEqual(calls, [
        ['stage', 'ws-bound', 'attachment-1'],
        ['resolve', 'ws-bound', 'stage-1'],
        ['release', 'ws-bound', 'stage-1'],
    ]);

    const forged = await send({
        type: MSG.WORKBENCH_ATTACHMENT_STAGING,
        operation: 'stage',
        workspaceName: 'ws-other',
        attachment,
    });
    assert.equal(forged.pending, undefined);
    assert.deepEqual(forged.reply, {ok: false, error: 'attachment staging workspace mismatch'});
    assert.equal(calls.length, 3, 'forged workspace never reaches the staging repository');
});

await log('workspace.list action triggers refresh dispatch', async () => {
    globalThis.chrome = createChromeMock();
    const sent = [];
    let refreshed = 0;
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async (action) => {
            sent.push(action);
            return { ok: true, data: {} };
        }),
        onRefresh: () => {
            refreshed += 1;
        },
    });

    router.handleInboundAction({
        v: 1,
        id: 'evt-1',
        type: ACTION_TYPES.WORKSPACE_LIST,
        payload: { reason: 'test', workspaces: [], activeWorkspaceName: null },
    });

    assert.equal(refreshed, 1);
    assert.equal(sent.length, 0);
});

await log('window focus keeps workspace session scoped', async () => {
    globalThis.chrome = createChromeMock();
    const sent = [];
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async (action) => {
            sent.push(action);
            return { ok: true, data: { workspaceName: 'ws-1', tabName: 'tab-1' } };
        }),
        onRefresh: () => undefined,
    });

    router.handleMessage(
        {
            type: MSG.HELLO,
            tabName: 'token-1',
            url: 'https://example.com',
        },
        {
            tab: { id: 11, windowId: 7, url: 'https://example.com' },
        },
        () => undefined,
    );
    router.handleInboundAction({
        v: 1,
        id: 'evt-2',
        type: ACTION_TYPES.TAB_BOUND,
        payload: {
            workspaceName: 'ws-1',
            tabName: 'tab-1',
            url: 'https://example.com',
        },
    });
    router.onCreated({ id: 11, windowId: 7, url: 'https://example.com', title: 'Example' });
    await new Promise((resolve) => setTimeout(resolve, 20));

    router.onFocusChanged(7);
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.equal(sent.some((action) => action.type === ACTION_TYPES.WORKSPACE_SET_ACTIVE), false);
});

await log('window remove keeps router stable', async () => {
    globalThis.chrome = createChromeMock();
    const sent = [];
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async (action) => {
            sent.push(action);
            if (action.type === ACTION_TYPES.WORKSPACE_CREATE) {
                return { ok: true, data: { workspaceName: 'ws-new' } };
            }
            return { ok: true, data: {} };
        }),
        onRefresh: () => undefined,
    });

    router.onWindowRemoved(99);
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.equal(Array.isArray(sent), true);
});

await log('inbound tab.setActive activates the mapped tab without focusing its desktop window', async () => {
    const calls = [];
    globalThis.chrome = createChromeMock();
    chrome.tabs.update = async (tabId, updateInfo) => {
        calls.push(['tabs.update', tabId, updateInfo]);
        return { ok: true };
    };
    chrome.windows.update = async (windowId, updateInfo) => {
        calls.push(['windows.update', windowId, updateInfo]);
        return { ok: true };
    };
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async () => ({ ok: true, data: {} })),
        onRefresh: () => undefined,
    });
    router.restoreState({
        tabs: [{chromeTabNo: 11, bindingName: 'page-binding-11', lastUrl: 'https://example.com', windowId: 7, updatedAt: 1}],
        bindings: [{bindingName: 'page-binding-11', workspaceName: 'ws-bound', tabName: 'runtime-tab-11'}],
        activeChromeTabNo: null,
        activeWindowId: null,
    });
    router.handleInboundAction({
        v: 1,
        id: 'activate-tab',
        type: ACTION_TYPES.TAB_SET_ACTIVE,
        workspaceName: 'ws-bound',
        payload: { tabName: 'runtime-tab-11' },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.deepEqual(calls, [['tabs.update', 11, { active: true }]]);
});

await log('inbound tab.close resolves workspace tabName through the page binding map', async () => {
    const calls = [];
    globalThis.chrome = createChromeMock();
    chrome.tabs.remove = async (tabId) => {calls.push(['tabs.remove', tabId]);};
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async () => ({ok: true, data: {}})),
        onRefresh: () => undefined,
    });
    router.restoreState({
        tabs: [{chromeTabNo: 12, bindingName: 'page-binding-12', lastUrl: 'https://example.com/side', windowId: 7, updatedAt: 1}],
        bindings: [{bindingName: 'page-binding-12', workspaceName: 'ws-bound', tabName: 'runtime-tab-12'}],
        activeChromeTabNo: null,
        activeWindowId: null,
    });

    await router.handleTabClose({
        v: 1,
        id: 'close-tab',
        type: ACTION_TYPES.TAB_CLOSE,
        workspaceName: 'ws-bound',
        payload: {tabName: 'runtime-tab-12'},
    });

    assert.deepEqual(calls, [['tabs.remove', 12]]);
});

await log('browser lifecycle emits workspace tabName, never page bindingName', async () => {
    globalThis.chrome = createChromeMock();
    const sent = [];
    chrome.tabs.query = async ({windowId}) => [{id: 13, windowId, url: 'https://example.com/side', active: true}];
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async (action) => {
            sent.push(action);
            return {ok: true, data: {}};
        }),
        onRefresh: () => undefined,
    });
    router.restoreState({
        tabs: [{chromeTabNo: 13, bindingName: 'page-binding-13', lastUrl: 'https://example.com/side', windowId: 7, updatedAt: 1}],
        bindings: [{bindingName: 'page-binding-13', workspaceName: 'ws-bound', tabName: 'runtime-tab-13'}],
        activeChromeTabNo: null,
        activeWindowId: null,
    });

    router.onActivated({tabId: 13, windowId: 7});
    await new Promise((resolve) => setTimeout(resolve, 20));
    const activated = sent.find((action) => action.type === ACTION_TYPES.TAB_ACTIVATED);
    assert.equal(activated?.payload?.tabName, 'runtime-tab-13');
    assert.equal('tabRef' in (activated?.payload ?? {}), false);

    router.onRemoved(13);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const closed = sent.find((action) => action.type === ACTION_TYPES.TAB_CLOSED);
    assert.equal(closed?.payload?.tabName, 'runtime-tab-13');
    assert.equal('tabRef' in (closed?.payload ?? {}), false);
});

await log('inbound workspace.setActive never focuses a desktop window', async () => {
    const calls = [];
    globalThis.chrome = createChromeMock();
    chrome.windows.update = async (windowId, updateInfo) => {
        calls.push(['windows.update', windowId, updateInfo]);
        return { ok: true };
    };
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async () => ({ ok: true, data: {} })),
        onRefresh: () => undefined,
    });

    router.onActivated({ tabId: 11, windowId: 7 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    calls.length = 0;
    router.handleInboundAction({
        v: 1,
        id: 'activate-workspace',
        type: ACTION_TYPES.WORKSPACE_SET_ACTIVE,
        payload: { workspaceName: 'ws-bound' },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.deepEqual(calls, []);
});

await log('workspace.create returns workspace shell without opening window', async () => {
    globalThis.chrome = createChromeMock();
    const sent = [];
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async (action) => {
            sent.push(action);
            if (action.type === ACTION_TYPES.WORKSPACE_CREATE) {
                return { ok: true, data: { workspaceName: 'ws-new' } };
            }
            return { ok: true, data: {} };
        }),
        onRefresh: () => undefined,
    });

    let reply = null;
    router.handleMessage(
        {
            type: MSG.ACTION,
            action: {
                v: 1,
                id: 'create-1',
                type: ACTION_TYPES.WORKSPACE_CREATE,
                payload: { startUrl: 'https://example.com/new' },
            },
        },
        { tab: { id: 11, windowId: 7, url: 'https://example.com' } },
        (payload) => {
            reply = payload;
        },
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(reply?.type, `${ACTION_TYPES.WORKSPACE_CREATE}.result`);
    assert.equal(typeof reply?.payload?.workspaceName, 'string');
    assert.equal(reply?.payload?.windowId, undefined);
    assert.equal(reply?.payload?.pending, undefined);
    assert.equal(sent.some((action) => action.type === ACTION_TYPES.TAB_PING), false);
});

await log('inbound tab.open creates the Chrome tab at the requested startUrl', async () => {
    globalThis.chrome = createChromeMock();
    const created = [];
    chrome.tabs.create = async (options) => {
        created.push(options);
        return {id: 22, windowId: 7, url: options.url};
    };
    chrome.tabs.get = async (tabId) => ({id: tabId, windowId: 7, url: created.at(-1)?.url ?? 'about:blank'});
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async (action) => {
            if (action.type === ACTION_TYPES.TAB_OPENED) {
                return {ok: true, data: {workspaceName: 'ws-bound', tabName: action.payload?.createId}};
            }
            return {ok: true, data: {}};
        }),
        onRefresh: () => undefined,
    });

    router.handleInboundAction({
        v: 1,
        id: 'open-business-page',
        type: ACTION_TYPES.TAB_OPEN,
        workspaceName: 'ws-bound',
        payload: {createId: 'create-business', startUrl: 'http://127.0.0.1:19000/customer/profile'},
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.deepEqual(created, [{url: 'http://127.0.0.1:19000/customer/profile', active: true}]);
});

await log('panel control actions are not rebound to sender workspace', async () => {
    globalThis.chrome = createChromeMock();
    const sent = [];
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async (action) => {
            sent.push(action);
            if (action.type === ACTION_TYPES.WORKSPACE_LIST) {
                return { ok: true, data: { activeWorkspaceName: 'ws-bound', workspaces: [{ workspaceName: 'ws-bound', tabCount: 1 }] } };
            }
            if (action.type === ACTION_TYPES.TAB_OPENED) {
                return { ok: true, data: { workspaceName: 'ws-bound', tabName: 'tab-bound' } };
            }
            if (action.type === ACTION_TYPES.WORKSPACE_CREATE) {
                return { ok: true, data: { workspaceName: 'ws-new' } };
            }
            return { ok: true, data: {} };
        }),
        onRefresh: () => undefined,
    });

    router.handleInboundAction({
        v: 1,
        id: 'bind-bound-1',
        type: ACTION_TYPES.TAB_BIND,
        workspaceName: 'ws-bound',
        payload: { tabName: 'tab-bound', chromeTabNo: 11, windowId: 7 },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    let reply = null;
    router.handleMessage(
        {
            type: MSG.ACTION,
            action: {
                v: 1,
                id: 'create-bound-1',
                type: ACTION_TYPES.WORKSPACE_CREATE,
                payload: {},
            },
        },
        { tab: { id: 11, windowId: 7, url: 'https://example.com' } },
        (payload) => {
            reply = payload;
        },
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    const createAction = sent.find((action) => action.type === ACTION_TYPES.WORKSPACE_CREATE);
    assert.equal(reply?.type, `${ACTION_TYPES.WORKSPACE_CREATE}.result`);
    assert.equal(createAction?.workspaceName, undefined);
});

await log('panel record actions are rebound without refreshing recordings', async () => {
    globalThis.chrome = createChromeMock();
    const sent = [];
    let refreshed = 0;
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async (action) => {
            sent.push(action);
            if (action.type === ACTION_TYPES.WORKSPACE_LIST) {
                return { ok: true, data: { activeWorkspaceName: 'ws-bound', workspaces: [{ workspaceName: 'ws-bound', tabCount: 1 }] } };
            }
            if (action.type === ACTION_TYPES.TAB_OPENED) {
                return { ok: true, data: { workspaceName: 'ws-bound', tabName: 'tab-bound' } };
            }
            return { ok: true, data: {} };
        }),
        onRefresh: () => {
            refreshed += 1;
        },
    });

    router.handleInboundAction({
        v: 1,
        id: 'bind-bound-2',
        type: ACTION_TYPES.TAB_BIND,
        workspaceName: 'ws-bound',
        payload: { tabName: 'tab-bound', chromeTabNo: 11, windowId: 7 },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    refreshed = 0;

    let reply = null;
    router.handleMessage(
        {
            type: MSG.ACTION,
            action: {
                v: 1,
                id: 'record-event-1',
                type: ACTION_TYPES.RECORD_EVENT,
                payload: { id: 's1', name: 'browser.click', args: { selector: '#submit' } },
            },
        },
        { tab: { id: 11, windowId: 7, url: 'https://example.com' } },
        (payload) => {
            reply = payload;
        },
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    const recordAction = sent.find((action) => action.type === ACTION_TYPES.RECORD_EVENT);
    assert.equal(reply?.type, `${ACTION_TYPES.RECORD_EVENT}.result`, JSON.stringify(reply));
    assert.equal(recordAction?.workspaceName, 'ws-bound');
    assert.equal(recordAction?.payload?.tabName, 'tab-bound');
    assert.equal(refreshed, 0);
});

await log('tabs.onCreated emits tab.opened binding action', async () => {
    globalThis.chrome = createChromeMock();
    const sent = [];
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async (action) => {
            sent.push(action);
            if (action.type === ACTION_TYPES.TAB_OPENED) {
                return { ok: true, data: { workspaceName: 'ws-1', tabName: 'tab-new' } };
            }
            return { ok: true, data: {} };
        }),
        onRefresh: () => undefined,
    });

    router.handleMessage(
        {
            type: MSG.HELLO,
            tabName: 'token-1',
            url: 'https://example.com',
        },
        {
            tab: { id: 11, windowId: 7, url: 'https://example.com' },
        },
        () => undefined,
    );
    router.handleInboundAction({
        v: 1,
        id: 'evt-bind',
        type: ACTION_TYPES.TAB_BOUND,
        payload: {
            workspaceName: 'ws-1',
            tabName: 'tab-1',
            url: 'https://example.com',
        },
    });

    router.onCreated({ id: 22, windowId: 7, url: 'https://example.com/new', title: 'New' });
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.equal(sent.some((action) => action.type === ACTION_TYPES.TAB_OPENED), true);
});

await log('runtime bootstrap tab is never published as a workspace tab', async () => {
    globalThis.chrome = createChromeMock();
    const sent = [];
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async (action) => {
            sent.push(action);
            return {ok: true, data: {}};
        }),
        onRefresh: () => undefined,
    });

    router.onCreated({
        id: 23,
        windowId: 7,
        url: 'http://127.0.0.1:17600/rpa-start?rpaRuntimeBootstrap=1',
        title: 'RPA bootstrap',
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.equal(sent.some((action) => action.type === ACTION_TYPES.TAB_OPENED), false);
});

await log('tabs.onCreated emits tab.opened once for pre-bound URL mapping', async () => {
    globalThis.chrome = createChromeMock();
    const sent = [];
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async (action) => {
            sent.push(action);
            if (action.type === ACTION_TYPES.TAB_OPENED) {
                return { ok: true, data: { workspaceName: 'ws-url', tabName: 'tab-new' } };
            }
            return { ok: true, data: {} };
        }),
        onRefresh: () => undefined,
    });

    router.handleInboundAction({
        v: 1,
        id: 'evt-prebind',
        type: ACTION_TYPES.TAB_BOUND,
        payload: { workspaceName: 'ws-url', tabName: 'tab-pre', url: 'https://example.com/pre' },
    });

    router.onCreated({
        id: 21,
        windowId: 31,
        url: 'https://example.com/new',
        title: 'RPA Start',
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    const openedCount = sent.filter((action) => action.type === ACTION_TYPES.TAB_OPENED).length;
    assert.equal(openedCount, 1);
});

await log('workflow.open projection uses workspaceName/tabName without payload tabName', async () => {
    globalThis.chrome = createChromeMock();
    let refreshed = 0;
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async () => ({ ok: true, data: {} })),
        onRefresh: () => {
            refreshed += 1;
        },
    });

    router.handleInboundAction({
        v: 1,
        id: 'evt-workflow-open',
        type: `${ACTION_TYPES.WORKFLOW_OPEN}.result`,
        payload: { workspaceName: 'ws-1', tabName: 'tab-1' },
    });
    assert.equal(refreshed, 1);
});

await log('agent-created window binds from preferred content tabName', async () => {
    globalThis.chrome = createChromeMock();
    chrome.tabs.get = async (tabName) => ({ id: tabName, windowId: 44, url: 'https://example.com/agent' });
    const sent = [];
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async (action) => {
            sent.push(action);
            return { ok: true, data: {} };
        }),
        onRefresh: () => undefined,
    });

    router.handleInboundAction({
        v: 1,
        id: 'evt-agent-tab-bound',
        type: ACTION_TYPES.TAB_BOUND,
        workspaceName: 'ws-agent',
        payload: {
            workspaceName: 'ws-agent',
            tabName: 'tab-agent',
            url: 'https://example.com/agent',
        },
    });

    let tokenReply = null;
    router.handleMessage(
        {
            type: MSG.ENSURE_BOUND_TOKEN,
            tabName: 'tab-agent',
            url: 'https://example.com/agent',
        },
        { tab: { id: 33, windowId: 44, url: 'https://example.com/agent' } },
        (payload) => {
            tokenReply = payload;
        },
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.equal(tokenReply?.ok, true);
    assert.equal(tokenReply?.tabName, 'tab-agent');
    assert.equal(tokenReply?.workspaceName, 'ws-agent');
    assert.equal(sent.some((action) => action.type === ACTION_TYPES.TAB_OPENED), false);

    let actionReply = null;
    router.handleMessage(
        {
            type: MSG.ACTION,
            action: {
                v: 1,
                id: 'agent-record-event',
                type: ACTION_TYPES.RECORD_EVENT,
                workspaceName: 'stale-default',
                payload: { id: 's-agent', name: 'browser.click', args: { selector: '#submit' } },
            },
        },
        { tab: { id: 33, windowId: 44, url: 'https://example.com/agent' } },
        (payload) => {
            actionReply = payload;
        },
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    const recordAction = sent.find((action) => action.type === ACTION_TYPES.RECORD_EVENT);
    assert.equal(actionReply?.type, `${ACTION_TYPES.RECORD_EVENT}.result`, JSON.stringify(actionReply));
    assert.equal(recordAction?.workspaceName, 'ws-agent');
    assert.equal(recordAction?.payload?.tabName, 'tab-agent');
});

await log('workspace.list works without tab token', async () => {
    globalThis.chrome = createChromeMock();
    chrome.tabs.sendMessage = (tabName, message, cb) => {
        if (tabName === 99 && message?.type === MSG.GET_TOKEN) {
            cb({ ok: false });
            return;
        }
        if (message?.type === MSG.GET_TOKEN) {
            cb({ ok: true, tabName: 'token-new', url: 'https://example.com/new' });
            return;
        }
        cb({ ok: true });
    };
    chrome.tabs.query = async ({ windowId }) => {
        if (windowId === 88) {return [];}
        return [{ id: 11, windowId, url: 'https://example.com' }];
    };
    const sent = [];
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async (action) => {
            sent.push(action);
            if (action.type === ACTION_TYPES.WORKSPACE_LIST) {
                return { ok: true, data: { workspaces: [{ workspaceName: 'ws-shell', tabCount: 0 }], activeWorkspaceName: 'ws-shell' } };
            }
            return { ok: true, data: {} };
        }),
        onRefresh: () => undefined,
    });

    let reply;
    router.handleMessage(
        {
            type: MSG.ACTION,
            action: {
                v: 1,
                id: 'list-no-token',
                type: ACTION_TYPES.WORKSPACE_LIST,
                payload: {},
            },
        },
        { tab: { id: 99, windowId: 88, url: 'https://example.com/new' } },
        (payload) => {
            reply = payload;
        },
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.equal(reply?.type, `${ACTION_TYPES.WORKSPACE_LIST}.result`);
    assert.equal(Array.isArray(reply?.payload?.workspaces), true);
    assert.equal(sent.some((action) => action.type === ACTION_TYPES.WORKSPACE_LIST), true);
});

await log('router rejects non-request action type from panel ingress', async () => {
    globalThis.chrome = createChromeMock();
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async () => {
            throw new Error('ws should not be called');
        }),
        onRefresh: () => undefined,
    });

    let reply;
    router.handleMessage(
        {
            type: MSG.ACTION,
            action: {
                v: 1,
                id: 'bad-evt',
                type: 'play.step.finished',
                payload: { stepId: 's1' },
            },
        },
        { tab: { id: 11, windowId: 7, url: 'https://example.com' } },
        (payload) => {
            reply = payload;
        },
    );

    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(reply?.type, 'action.dispatch.failed');
    assert.equal(reply?.payload?.code, 'ERR_BAD_ARGS');
});

await log('router snapshot restores tab identity without reopening existing tabs', async () => {
    globalThis.chrome = createChromeMock();
    const firstSent = [];
    const first = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async (action) => {
            firstSent.push(action);
            if (action.type === ACTION_TYPES.TAB_OPENED) {
                return {ok: true, data: {tabName: 'tab-preserved'}};
            }
            return {ok: true, data: {}};
        }),
        onRefresh: () => undefined,
    });
    first.onCreated({id: 11, windowId: 7, url: 'https://example.com'});
    await new Promise((resolve) => setTimeout(resolve, 30));
    const snapshot = first.snapshotState();
    assert.equal(snapshot.tabs[0]?.bindingName, 'tab-preserved');
    assert.equal(snapshot.bindings[0]?.tabName, 'tab-preserved');

    const secondSent = [];
    const second = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async (action) => {
            secondSent.push(action);
            return {ok: true, data: {}};
        }),
        onRefresh: () => undefined,
    });
    second.restoreState(snapshot);
    await second.bootstrapState();
    assert.deepEqual(second.snapshotState(), snapshot);
    assert.equal(secondSent.some((action) => action.type === ACTION_TYPES.TAB_OPENED), false);
});

await log('source guard: content and newtab avoid legacy lifecycle publication', async () => {
    const contentSrc = fs.readFileSync(new URL('../content/token_bridge.ts', import.meta.url), 'utf8');
    const contentEntrySrc = fs.readFileSync(new URL('../entry/content.ts', import.meta.url), 'utf8');
    const startSrc = fs.readFileSync(new URL('../start/newtab.ts', import.meta.url), 'utf8');
    const newtabHtml = fs.readFileSync(new URL('../../newtab.html', import.meta.url), 'utf8');
    const mainManifest = JSON.parse(fs.readFileSync(new URL('../../manifest.json', import.meta.url), 'utf8'));
    assert.equal(contentSrc.includes("type: 'tab.init'"), false);
    assert.equal(contentEntrySrc.includes("searchParams.get('rpaRuntimeBootstrap') === '1'"), true);
    assert.equal(contentEntrySrc.includes("type: 'RPA_RUNTIME_BOOTSTRAP_WAKE'"), true);
    assert.equal(startSrc.includes("'tab.init'"), false);
    assert.equal(startSrc.includes("sendAction<BoundTokenData>('tab.opened'"), false);
    assert.equal(startSrc.includes("sendRuntimeAction<RuntimeTabList>(session, 'tab.list'"), true);
    const runtimeMessages = startSrc.match(/chrome\.runtime\.sendMessage/gu) ?? [];
    assert.equal(runtimeMessages.length, 1, 'newtab may message the SW only for the private bind handshake');
    assert.equal(startSrc.includes('MSG.ENSURE_BOUND_TOKEN'), true);
    assert.equal(mainManifest.chrome_url_overrides.newtab, 'newtab.html');
    assert.equal(newtabHtml.includes('src="./start/newtab.js"'), true);
    assert.equal(mainManifest.content_security_policy.extension_pages.includes('ws://127.0.0.1:*'), true);
    assert.equal(mainManifest.content_security_policy.extension_pages.includes('ws://localhost:*'), true);
    assert.equal(mainManifest.content_security_policy.extension_pages.includes(':17333'), false);
});

await log('MSG.PRODUCT travels as one agent.product Action over the session WS without base-URL config', async () => {
    globalThis.chrome = createChromeMock();
    const storageReads = [];
    const baseGet = globalThis.chrome.storage.local.get;
    globalThis.chrome.storage.local.get = (keys, cb) => {
        storageReads.push(JSON.stringify(keys));
        return baseGet(keys, cb);
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = () => {
        throw new Error('the ordinary product path must not perform HTTP');
    };
    try {
        const sent = [];
        const router = createCmdRouter({
            sessionWorkspaceName: 'ws-bound',
            actionClient: {
                sendAction: async (action) => {
                    sent.push(action);
                    return {
                        v: 1,
                        id: 'reply-product',
                        type: `${action.type}.result`,
                        replyTo: action.id,
                        payload: {workspace: 'ws-bound', reservation: {owner: 'none', humanControl: 'none'}},
                    };
                },
            },
            onRefresh: () => undefined,
        });

        let response;
        const pending = router.handleMessage(
            {type: MSG.PRODUCT, request: {verb: 'workspaceView'}},
            {},
            (payload) => { response = payload; },
        );
        assert.equal(pending, true);
        await new Promise((resolve) => setTimeout(resolve, 20));

        assert.equal(sent.length, 1, 'one Action per product request');
        assert.equal(sent[0].type, ACTION_TYPES.AGENT_PRODUCT);
        assert.equal(sent[0].workspaceName, 'ws-bound');
        assert.deepEqual(sent[0].payload, {verb: 'workspaceView'});
        assert.equal(response?.ok, true);
        assert.deepEqual(response.data, {workspace: 'ws-bound', reservation: {owner: 'none', humanControl: 'none'}});
        assert.equal(storageReads.length, 0, 'the product path must not touch chrome.storage at all');
    } finally {
        globalThis.fetch = originalFetch;
    }
});

await log('Workbench execution-producing Chat actions are pinned to the originating bound page', async () => {
    globalThis.chrome = createChromeMock();
    const sent = [];
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: withActionReplies(async (action) => {
            sent.push(action);
            return {ok: true, data: {}};
        }),
        onRefresh: () => undefined,
    });
    router.handleInboundAction({
        v: 1,
        id: 'bind-product-chat',
        type: ACTION_TYPES.TAB_BIND,
        workspaceName: 'ws-bound',
        payload: {tabName: 'tab-bound', chromeTabNo: 11, windowId: 7},
    });
    await new Promise((resolve) => setTimeout(resolve, 10));

    const cases = [
        {
            request: {verb: 'chatAppendUser', chatId: 'default', text: 'summarize this page'},
            expected: {verb: 'chatAppendUser', chatId: 'default', text: 'summarize this page', tabName: 'tab-bound'},
        },
        {
            request: {verb: 'chatEditUser', chatId: 'default', turnId: 'turn-1', text: 'summarize only totals'},
            expected: {verb: 'chatEditUser', chatId: 'default', turnId: 'turn-1', text: 'summarize only totals', tabName: 'tab-bound'},
        },
        {
            request: {verb: 'chatRegenerate', chatId: 'default', turnId: 'turn-1'},
            expected: {verb: 'chatRegenerate', chatId: 'default', turnId: 'turn-1', tabName: 'tab-bound'},
        },
    ];
    for (const item of cases) {
        let response;
        const before = sent.length;
        router.handleMessage(
            {type: MSG.PRODUCT, request: item.request},
            {tab: {id: 11, windowId: 7, url: 'https://example.com'}},
            (payload) => { response = payload; },
        );
        await new Promise((resolve) => setTimeout(resolve, 20));
        const productAction = sent.slice(before).find((action) => action.type === ACTION_TYPES.AGENT_PRODUCT);
        assert.equal(response?.ok, true);
        assert.deepEqual(productAction?.payload, item.expected);
    }
});

await log('MSG.PRODUCT converts Action failures preserving stale/not_found/conflict/bad_args classification', async () => {
    globalThis.chrome = createChromeMock();
    const cases = [
        ['ERR_STALE', 'stale', undefined],
        ['ERR_NOT_FOUND', 'not_found', undefined],
        ['ERR_CONFLICT', 'conflict', 'ERR_ACTIVITY_CONFLICT'],
        ['ERR_BAD_ARGS', 'bad_args', undefined],
        ['ERR_CLOSED', 'unreachable', undefined],
    ];
    for (const [code, expected, productCode] of cases) {
        const router = createCmdRouter({
            sessionWorkspaceName: 'ws-bound',
            actionClient: {
                sendAction: async (action) => ({
                    v: 1,
                    id: 'reply-product',
                    type: `${action.type}.failed`,
                    replyTo: action.id,
                    payload: {
                        code,
                        message: 'product command failed',
                        ...(productCode === undefined ? {} : {details: {productCode}}),
                    },
                }),
            },
            onRefresh: () => undefined,
        });
        let response;
        router.handleMessage(
            {type: MSG.PRODUCT, request: {verb: 'stopTask', taskId: 'task-1'}},
            {},
            (payload) => { response = payload; },
        );
        await new Promise((resolve) => setTimeout(resolve, 10));
        assert.equal(response?.ok, false, `${code} must map to a failed reply`);
        assert.equal(response.error.code, expected, `${code} maps to ${expected}`);
        assert.equal(response.error.detailCode, productCode ?? code, 'the original product code is preserved');
    }
});

await log('MSG.PRODUCT rejects malformed requests without touching the WS plane', async () => {
    globalThis.chrome = createChromeMock();
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-bound',
        actionClient: {
            sendAction: async () => {
                throw new Error('ws must not be called for malformed product requests');
            },
        },
        onRefresh: () => undefined,
    });
    let response;
    router.handleMessage({type: MSG.PRODUCT, request: {verb: 42}}, {}, (payload) => { response = payload; });
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(response?.ok, false);
    assert.equal(response.error.code, 'bad_args');
});

await log('source guard: product normal path has no service base URL configuration left', async () => {
    const routerSrc = fs.readFileSync(new URL('../background/cmd_router.ts', import.meta.url), 'utf8');
    const transportSrc = fs.readFileSync(new URL('../shared/product_transport.ts', import.meta.url), 'utf8');
    assert.equal(routerSrc.includes('rpaProductBaseUrl'), false);
    assert.equal(routerSrc.includes('readProductBaseUrl'), false);
    assert.equal(routerSrc.includes('createProductHttpClient'), false);
    assert.equal(transportSrc.includes('rpaProductBaseUrl'), false);
    assert.equal(transportSrc.includes('readProductBaseUrl'), false);
    assert.equal(transportSrc.includes('PRODUCT_BASE_URL_KEY'), false);
});

await log('Workbench buildPropose gets an authoring-length WS timeout without changing ordinary product timeouts', async () => {
    globalThis.chrome = createChromeMock();
    const calls = [];
    const router = createCmdRouter({
        sessionWorkspaceName: 'ws-build-timeout',
        actionClient: {
            sendAction: async (action, options) => {
                calls.push({action, options});
                return toReplyAction(action, {ok: true, data: {proposalId: 'p1', source: 'output ok = input.ok', semanticChangeSummary: 'ok', changed: true}});
            },
        },
        onRefresh: () => undefined,
    });
    let response;
    router.handleMessage(
        {type: MSG.PRODUCT, request: {verb: 'buildPropose', chatId: 'default', source: '', instruction: 'Create it.'}},
        {},
        (payload) => { response = payload; },
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(response?.ok, true);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].options, {timeoutMs: 120_000});
});
