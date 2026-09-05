/**
 * token_bridge：tabName 管理 + hello 绑定。
 *
 * 设计说明：
 * - tabName 保存在 sessionStorage，并同步挂到 window 便于调试。
 * - hello 在导航变更时发送，确保 SW 侧及时更新映射。
 */

import { MSG } from '../shared/protocol.js';
import { send } from '../shared/send.js';

declare global {
    interface Window {
        __rpa_tab_name?: string;
        __rpaTokenInjected?: boolean;
    }
}

const TAB_NAME_KEY = '__rpa_tab_name';
const TAB_NAME_CONFIRMED_KEY = '__rpa_tab_name_confirmed';
const TAB_NAME_WIN_NAME_PREFIX = '__RPA_TAB_NAME__:';
const BIND_DEADLINE_MS = 5000;
const BIND_RETRY_MS = 100;

type BoundTokenReply = Readonly<{
    ok: boolean;
    tabName?: string;
    workspaceName?: string;
}>;

const sleep = async (ms: number): Promise<void> => {
    await new Promise<void>((resolve) => {
        window.setTimeout(() => { resolve(); }, ms);
    });
};

const requestBoundToken = async (preferredTabName: string): Promise<BoundTokenReply> =>
    await new Promise((resolve) => {
        chrome.runtime.sendMessage(
            {
                type: MSG.ENSURE_BOUND_TOKEN,
                source: 'extension.content',
                // Only trust agent-injected window.name; opener/sessionStorage can leak across window.open.
                tabName: preferredTabName,
                url: location.href,
                title: document.title,
                at: Date.now(),
            },
            (response: unknown) => {
                if (chrome.runtime.lastError || typeof response !== 'object' || response === null) {
                    resolve({ok: false});
                    return;
                }
                const record = response as Record<string, unknown>;
                resolve({
                    ok: record.ok === true,
                    ...(typeof record.tabName === 'string' ? {tabName: record.tabName} : {}),
                    ...(typeof record.workspaceName === 'string' ? {workspaceName: record.workspaceName} : {}),
                });
            },
        );
    });

const readTokenFromWindowName = (): string | null => {
    try {
        // Popup/new-tab created via window.open can inherit opener's window.name.
        // Treat such inherited value as untrusted to avoid cross-tab token bleed.
        const opener = window.opener as Window | null;
        if (opener && !opener.closed) {return null;}
        const raw = window.name;
        if (!raw.startsWith(TAB_NAME_WIN_NAME_PREFIX)) {return null;}
        const token = raw.slice(TAB_NAME_WIN_NAME_PREFIX.length).trim();
        return token || null;
    } catch {
        return null;
    }
};

const writeTokenToWindowName = (tabName: string) => {
    try {
        window.name = `${TAB_NAME_WIN_NAME_PREFIX}${tabName}`;
    } catch {
        // ignore window.name write failures
    }
};

export const ensureTabName = (): string => {
    const fromWindow = readTokenFromWindowName();
    if (fromWindow) {
        sessionStorage.setItem(TAB_NAME_KEY, fromWindow);
        window.__rpa_tab_name = fromWindow;
        return fromWindow;
    }
    const fromSession = sessionStorage.getItem(TAB_NAME_KEY);
    if (fromSession) {
        window.__rpa_tab_name = fromSession;
        return fromSession;
    }
    return '';
};

export const ensureTabNameAsync = async (): Promise<{ tabName: string; workspaceName: string }> => {
    ensureTabName();
    const preferredTabName = readTokenFromWindowName() ?? '';
    const deadline = Date.now() + BIND_DEADLINE_MS;
    let runtimeReply: BoundTokenReply = {ok: false};
    while (Date.now() < deadline) {
        runtimeReply = await requestBoundToken(preferredTabName);
        if (runtimeReply.ok && runtimeReply.tabName) {break;}
        await sleep(BIND_RETRY_MS);
    }
    if (!runtimeReply.ok || !runtimeReply.tabName) {
        throw new Error('bound tab token unavailable after binding retry');
    }
    const tabName = runtimeReply.tabName;
    const workspaceName = runtimeReply.workspaceName ?? '';
    sessionStorage.setItem(TAB_NAME_KEY, tabName);
    sessionStorage.setItem(TAB_NAME_CONFIRMED_KEY, '1');
    writeTokenToWindowName(tabName);
    window.__rpa_tab_name = tabName;
    return { tabName, workspaceName };
};

export const bindHello = (_tabName: string, onHello?: () => void): () => void => {
    const sendHello = () => {
        void send.hello({ url: location.href, tabName: readTokenFromWindowName() ?? '' });
        onHello?.();
    };

    // History mutations happen in the page's main world and are forwarded by url_change_bridge.
    window.addEventListener('rpa:url-changed', sendHello);
    window.addEventListener('popstate', sendHello);
    window.addEventListener('hashchange', sendHello);
    sendHello();

    return () => {
        window.removeEventListener('rpa:url-changed', sendHello);
        window.removeEventListener('popstate', sendHello);
        window.removeEventListener('hashchange', sendHello);
    };
};
