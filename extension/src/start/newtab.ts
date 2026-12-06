export {};

const TAB_TOKEN_KEY = '__rpa_tab_token';
const TAB_NAME_KEY = '__rpa_tab_name';
const TAB_NAME_CONFIRMED_KEY = '__rpa_tab_name_confirmed';
const TAB_NAME_WIN_NAME_PREFIX = '__RPA_TAB_NAME__:';

const wsStatusEl = document.getElementById('wsStatus');
const connectionPillEl = document.getElementById('connectionPill');
const restoreStatusEl = document.getElementById('restoreStatus');
const restoreListEl = document.getElementById('restoreList');
const refreshRestoreBtn = document.getElementById('refreshRestore');
const modelSetupEl = document.getElementById('modelSetup');
const modelProviderEl = document.getElementById('modelProvider') as HTMLInputElement | null;
const modelNameEl = document.getElementById('modelName') as HTMLInputElement | null;
const modelBaseUrlEl = document.getElementById('modelBaseUrl') as HTMLInputElement | null;
const modelApiKeyEl = document.getElementById('modelApiKey') as HTMLInputElement | null;
const modelSetupStatusEl = document.getElementById('modelSetupStatus');
const saveModelSetupBtn = document.getElementById('saveModelSetup') as HTMLButtonElement | null;
const testModelSetupBtn = document.getElementById('testModelSetup') as HTMLButtonElement | null;
const modelSettingsBtn = document.getElementById('modelSettingsBtn') as HTMLButtonElement | null;
const log = (...args: unknown[]) => { console.warn('[RPA:newtab]', ...args); };

declare global {
    interface Window {
        __rpa_tab_token?: string;
        __rpa_tab_name?: string;
        __TAB_TOKEN__?: string;
        __rpa_start_error?: string;
    }
}

type ActionError = { message?: string };
type ActionResult<TData = unknown> = {
    ok: boolean;
    data?: TData;
    error?: ActionError;
};

type WsActionEnvelope = {
    type?: string;
    replyTo?: string;
    payload?: unknown;
};

type AutomationItem = {
    name: string;
    description?: string;
    status?: 'ready' | 'needs_review' | 'broken' | 'unknown';
};

type ProductLibrarySummary = {
    automations?: AutomationItem[];
};

type AutomationRunData = {
    ok?: boolean;
    output?: unknown;
};
type ModelSetupStatus = {
    configured?: boolean;
    credentialConfigured?: boolean;
    provider?: string;
    model?: string;
    baseUrl?: string;
};
type ActionScope = {
    sessionWorkspace?: boolean;
    workspaceName?: string;
};

type BoundTokenData = {
    tabName?: string;
    workspaceName?: string;
    stale?: boolean;
};
type RuntimeTabListData = {
    workspaceName?: string;
    tabs?: Array<{
        tabName?: string;
        url?: string;
        active?: boolean;
    }>;
};
type BoundScope = { tabName: string; workspaceName: string };
type SessionConfig = { workspaceName: string; wsPort: number };
let boundScope: BoundScope | null = null;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;
const asString = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
const payloadForLog = (type: string, payload: Record<string, unknown>): Record<string, unknown> => {
    if (type !== 'agent.product' || !Object.hasOwn(payload, 'apiKey')) {
        return payload;
    }
    return {...payload, apiKey: '[redacted]'};
};
const readSessionConfigFromUrl = (): SessionConfig | null => {
    const params = new URLSearchParams(location.search);
    const workspaceName = (params.get('rpaWorkspaceName') ?? '').trim();
    const wsPort = Number(params.get('rpaWsPort') ?? '');
    if (!workspaceName || !Number.isInteger(wsPort) || wsPort <= 0) {return null;}
    return { workspaceName, wsPort };
};
const persistSessionConfig = async (config: SessionConfig | null) => {
    if (!config) {return;}
    await chrome.storage.local.set({
        rpaWorkspaceName: config.workspaceName,
        rpaWsPort: config.wsPort,
    });
};
const readSessionConfig = async (): Promise<SessionConfig> => {
    const fromUrl = readSessionConfigFromUrl();
    await persistSessionConfig(fromUrl);
    const values = await chrome.storage.local.get(['rpaWorkspaceName', 'rpaWsPort']);
    const workspaceName = typeof values.rpaWorkspaceName === 'string' ? values.rpaWorkspaceName.trim() : '';
    const rawWsPort = values.rpaWsPort as unknown;
    const wsPort = typeof rawWsPort === 'number' ? rawWsPort : typeof rawWsPort === 'string' ? Number(rawWsPort) : NaN;
    if (!workspaceName || !Number.isInteger(wsPort) || wsPort <= 0) {
        throw new Error('session config unavailable');
    }
    return { workspaceName, wsPort };
};
const parseActionResult = <TData = unknown>(value: unknown): ActionResult<TData> => {
    if (!isRecord(value)) {
        return { ok: false, error: { message: 'invalid payload' } };
    }
    const ok = value.ok === true;
    const errorRaw = value.error;
    const error = isRecord(errorRaw) ? { message: asString(errorRaw.message) } : undefined;
    const data = (value.data as TData | undefined);
    return { ok, data, error };
};

const parseWsReply = <TData = unknown>(value: unknown): ActionResult<TData> => {
    if (!isRecord(value)) {
        return { ok: false, error: { message: 'invalid action reply' } };
    }
    const type = asString(value.type) ?? '';
    const payload = value.payload;
    if (type.endsWith('.result')) {
        return { ok: true, data: payload as TData };
    }
    if (type.endsWith('.failed')) {
        const errorPayload = isRecord(payload) ? payload : {};
        return {
            ok: false,
            error: {
                message: asString(errorPayload.message) ?? 'action failed',
            },
        };
    }
    return parseActionResult<TData>(payload);
};

const setStatus = (text: string, ok = false) => {
    if (wsStatusEl) {
        wsStatusEl.textContent = text;
        wsStatusEl.classList.toggle('ok', ok);
    }
    connectionPillEl?.classList.toggle('ok', ok);
};

const offlineCopy = 'RPA 服务未连接。请保持启动终端运行；关闭旧窗口后，通过“启动RPA.cmd”或 pnpm start 重新打开 RPA 浏览器。';

const applyOfflineState = (message: string): void => {
    boundScope = null;
    window.__rpa_start_error = message;
    setStatus('Offline');
    const notice = document.getElementById('runtimeNotice');
    if (notice) {notice.hidden = false; notice.textContent = offlineCopy;}
    if (modelSetupEl) {modelSetupEl.hidden = true;}
    if (modelSetupStatusEl) {modelSetupStatusEl.textContent = offlineCopy;}
    if (restoreStatusEl) {restoreStatusEl.textContent = offlineCopy;}
    renderAutomationList([]);
    if (refreshRestoreBtn) {refreshRestoreBtn.textContent = 'Retry';}
    if (modelSettingsBtn) {modelSettingsBtn.disabled = true;}
    if (saveModelSetupBtn) {saveModelSetupBtn.disabled = true;}
    if (testModelSetupBtn) {testModelSetupBtn.disabled = true;}
};

const applyConnectedState = (): void => {
    window.__rpa_start_error = undefined;
    setStatus('Connected', true);
    const notice = document.getElementById('runtimeNotice');
    if (notice) {notice.hidden = true;}
    if (refreshRestoreBtn) {refreshRestoreBtn.textContent = 'Refresh';}
    if (modelSettingsBtn) {modelSettingsBtn.disabled = false;}
    if (saveModelSetupBtn) {saveModelSetupBtn.disabled = false;}
    if (testModelSetupBtn) {testModelSetupBtn.disabled = false;}
};

const applyTabName = (tabName: string) => {
    sessionStorage.setItem(TAB_TOKEN_KEY, tabName);
    sessionStorage.setItem(TAB_NAME_KEY, tabName);
    sessionStorage.setItem(TAB_NAME_CONFIRMED_KEY, '1');
    window.name = `${TAB_NAME_WIN_NAME_PREFIX}${tabName}`;
    window.__rpa_tab_token = tabName;
    window.__TAB_TOKEN__ = tabName;
    window.__rpa_tab_name = tabName;
};

const resolvePublishedTabName = async (): Promise<string> => {
    const deadline = Date.now() + 5000;
    let lastError = 'workspace tab is not published yet';
    while (Date.now() < deadline) {
        const listed = await sendAction<RuntimeTabListData>('tab.list', {}, {sessionWorkspace: true});
        if (listed.ok) {
            const tabs = Array.isArray(listed.data?.tabs) ? listed.data.tabs : [];
            const candidate = tabs.find((tab) => tab.active === true)
                ?? tabs.find((tab) => {
                    const url = tab.url ?? '';
                    return url.startsWith('chrome://newtab') || url.includes('/newtab.html');
                })
                ?? (tabs.length === 1 ? tabs[0] : undefined);
            const tabName = candidate?.tabName?.trim() ?? '';
            if (tabName) {return tabName;}
            lastError = `no unique active start tab in workspace (${String(tabs.length)} tabs)`;
        } else {
            lastError = listed.error?.message ?? 'tab.list failed';
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(lastError);
};

const ensureBoundToken = async (): Promise<BoundScope> => {
    const sessionConfig = await readSessionConfig();
    const currentToken = sessionStorage.getItem(TAB_TOKEN_KEY) ?? '';
    if (currentToken) {
        const reported = await sendAction<BoundTokenData>('tab.report', {
            tabName: currentToken,
            source: 'extension.newtab',
            url: location.href,
            title: document.title,
            at: Date.now(),
        }, {sessionWorkspace: true});
        if (reported.ok && reported.data?.stale !== true) {
            applyTabName(currentToken);
            return {tabName: currentToken, workspaceName: sessionConfig.workspaceName};
        }
    }

    const tabName = await resolvePublishedTabName();
    const reported = await sendAction<BoundTokenData>('tab.report', {
        tabName,
        source: 'extension.newtab',
        url: location.href,
        title: document.title,
        at: Date.now(),
    }, {sessionWorkspace: true});
    if (!reported.ok || reported.data?.stale === true) {
        throw new Error(reported.error?.message ?? 'published tab reference is stale');
    }
    applyTabName(tabName);
    return {
        tabName,
        workspaceName: reported.data?.workspaceName ?? sessionConfig.workspaceName,
    };
};

const sendHeartbeat = async (scope: BoundScope): Promise<void> => {
    const result = await sendAction('tab.ping', {
        tabName: scope.tabName,
        source: 'extension.newtab',
        url: location.href,
        title: document.title,
        at: Date.now(),
    }, {sessionWorkspace: true});
    if (!result.ok) {
        throw new Error(result.error?.message ?? 'Agent heartbeat failed');
    }
};

const sendAction = async <TData = unknown>(
    type: string,
    payload: Record<string, unknown> = {},
    scope: ActionScope = {},
    timeoutMs = 5000,
) =>
    await new Promise<ActionResult<TData>>((resolve) => {
        let settled = false;
        let ws: WebSocket | null = null;
        const requestId = crypto.randomUUID();
        const done = (result: ActionResult<TData>) => {
            if (settled) {return;}
            settled = true;
            ws?.close();
            resolve(result);
        };
        const timeout = setTimeout(() => {
            log('action.timeout', { type, requestId, payload: payloadForLog(type, payload), scope });
            done({ ok: false, error: { message: 'ws action timeout' } });
        }, timeoutMs);
        readSessionConfig()
            .then((sessionConfig) => {
                ws = new WebSocket(`ws://127.0.0.1:${String(sessionConfig.wsPort)}`);
                log('action.ws.connecting', { type, requestId, payload: payloadForLog(type, payload) });
                ws.addEventListener('open', () => {
                    log('action.ws.open', { type, requestId });
                    ws?.send(
                        JSON.stringify({
                            v: 1,
                            id: requestId,
                            type,
                            payload,
                            workspaceName: scope.workspaceName
                                ?? (scope.sessionWorkspace ? sessionConfig.workspaceName : undefined),
                        }),
                    );
                    log('action.sent', { type, requestId });
                });
                ws.addEventListener('message', (event) => {
                    const raw = typeof event.data === 'string' ? event.data : '{}';
                    const parsed = JSON.parse(raw) as unknown;
                    if (!isRecord(parsed)) {return;}
                    const message = parsed as WsActionEnvelope;
                    if (message.replyTo !== requestId) {return;}
                    clearTimeout(timeout);
                    const parsedPayload = parseWsReply<TData>(message);
                    log('action.reply', { type, requestId, ok: parsedPayload.ok, payload: parsedPayload });
                    done(parsedPayload);
                });
                ws.addEventListener('error', () => {
                    clearTimeout(timeout);
                    log('action.ws.error', { type, requestId });
                    done({ ok: false, error: { message: 'ws action error' } });
                });
            })
            .catch((error: unknown) => {
                clearTimeout(timeout);
                done({ ok: false, error: { message: error instanceof Error ? error.message : String(error) } });
            });
    });

const applyModelStatus = (status: ModelSetupStatus, showConfigured = false): boolean => {
    const configured = status.configured === true;
    if (modelProviderEl && status.provider) {modelProviderEl.value = status.provider;}
    if (modelNameEl && status.model) {modelNameEl.value = status.model;}
    if (modelBaseUrlEl && status.baseUrl) {modelBaseUrlEl.value = status.baseUrl;}
    if (modelApiKeyEl) {
        modelApiKeyEl.value = '';
        modelApiKeyEl.placeholder = status.credentialConfigured === true
            ? 'Leave blank to keep the current key'
            : 'Required for first setup';
    }
    if (modelSetupEl) {modelSetupEl.hidden = !showConfigured;}
    if (modelSetupStatusEl) {
        modelSetupStatusEl.textContent = configured
            ? '已保存模型设置。可点击“测试连接”检查接口是否能响应。'
            : '录制与回放无需 API。只有 AI 任务需要配置模型。';
    }
    return configured;
};

const refreshModelStatus = async (scope: BoundScope, showConfigured = false): Promise<boolean> => {
    const result = await sendAction<ModelSetupStatus>(
        'agent.product',
        {verb: 'modelStatus'},
        {workspaceName: scope.workspaceName},
    );
    if (!result.ok || !result.data) {
        if (modelSetupEl) {modelSetupEl.hidden = !showConfigured;}
        if (modelSetupStatusEl) {
            modelSetupStatusEl.textContent = `Could not read model setup: ${result.error?.message ?? 'unknown error'}`;
        }
        return false;
    }
    return applyModelStatus(result.data, showConfigured);
};

const saveModelSetup = async (): Promise<void> => {
    const scope = boundScope;
    if (!scope || !modelProviderEl || !modelNameEl || !modelBaseUrlEl || !modelApiKeyEl) {return;}
    const provider = modelProviderEl.value.trim();
    const model = modelNameEl.value.trim();
    const baseUrl = modelBaseUrlEl.value.trim();
    const apiKey = modelApiKeyEl.value.trim();
    if (!provider || !model || !baseUrl) {
        if (modelSetupStatusEl) {modelSetupStatusEl.textContent = 'Provider, model, and base URL are required.';}
        return;
    }
    if (saveModelSetupBtn) {saveModelSetupBtn.disabled = true;}
    if (testModelSetupBtn) {testModelSetupBtn.disabled = true;}
    if (modelSetupStatusEl) {modelSetupStatusEl.textContent = 'Saving setup…';}
    try {
        const result = await sendAction<ModelSetupStatus>(
            'agent.product',
            {
                verb: 'configureModel',
                provider,
                model,
                baseUrl,
                ...(apiKey ? {apiKey} : {}),
            },
            {workspaceName: scope.workspaceName},
        );
        if (!result.ok || !result.data) {
            if (modelSetupStatusEl) {modelSetupStatusEl.textContent = `Setup failed: ${result.error?.message ?? 'unknown error'}`;}
            return;
        }
        applyModelStatus(result.data, false);
        const status = document.getElementById('welcomeStatus');
        if (status) {status.textContent = 'AI 配置已保存。在上方粘贴目标网址，选择“AI 帮我操作”，打开后在右侧助手输入任务。';}
        document.getElementById('welcome')?.scrollIntoView({block: 'start'});
    } finally {
        if (saveModelSetupBtn) {saveModelSetupBtn.disabled = false;}
        if (testModelSetupBtn) {testModelSetupBtn.disabled = false;}
    }
};

const modelTestMessages: Record<string, string> = {
    invalid_settings: '请检查服务商、模型名和 API 地址。',
    missing_key: '请输入 API Key。更换服务商或接口地址时需要重新填写。',
    unauthorized: '认证失败。请检查 API Key 和模型访问权限。',
    not_found: '找不到接口或模型。请检查 API 地址和模型名。',
    quota: '服务限流或余额不足。请检查账户配额，或稍后重试。',
    timeout: '连接超时。请检查网络和 API 地址后重试。',
    unavailable: '模型服务未能完成请求。请检查网络、API 地址及服务状态。',
    invalid_response: '接口有响应，但未返回有效文本。请检查模型是否支持对话请求。',
};

const testModelSetup = async (): Promise<void> => {
    const scope = boundScope;
    const fields = [modelProviderEl, modelNameEl, modelBaseUrlEl, modelApiKeyEl];
    if (!scope || !modelProviderEl || !modelNameEl || !modelBaseUrlEl || !modelApiKeyEl || !modelSetupStatusEl) {return;}
    const provider = modelProviderEl.value.trim();
    const model = modelNameEl.value.trim();
    const baseUrl = modelBaseUrlEl.value.trim();
    const apiKey = modelApiKeyEl.value.trim();
    if (!provider || !model || !baseUrl) {
        modelSetupStatusEl.textContent = modelTestMessages.invalid_settings;
        return;
    }
    const controls = [...fields, saveModelSetupBtn, testModelSetupBtn];
    for (const control of controls) {if (control) {control.disabled = true;}}
    modelSetupStatusEl.textContent = '正在发送一条测试消息…';
    try {
        const result = await sendAction<{status: string; elapsedMs?: number}>(
            'agent.product',
            {verb: 'testModel', provider, model, baseUrl, ...(apiKey ? {apiKey} : {})},
            {workspaceName: scope.workspaceName},
            15_000,
        );
        const data = result.data;
        modelSetupStatusEl.textContent = data?.status === 'ok'
            ? `连接成功，模型已响应（${String(data.elapsedMs ?? 0)} ms）。当前填写内容可点击“保存 AI 配置”应用。`
            : data ? (modelTestMessages[data.status] ?? modelTestMessages.unavailable) : '模型测试服务暂不可用。请确认 RPA 浏览器已连接。';
    } finally {
        for (const control of fields) {if (control) {control.disabled = false;}}
        if (saveModelSetupBtn) {saveModelSetupBtn.disabled = !boundScope;}
        if (testModelSetupBtn) {testModelSetupBtn.disabled = !boundScope;}
    }
};

const runAutomation = async (automationName: string) => {
    if (restoreStatusEl) {
        restoreStatusEl.textContent = `Running ${automationName}…`;
    }
    const result = await sendAction<AutomationRunData>(
        'dsl.run',
        {dslName: automationName},
        {sessionWorkspace: true},
    );
    if (!result.ok) {
        if (restoreStatusEl) {
            restoreStatusEl.textContent = `Run failed: ${result.error?.message ?? 'unknown error'}`;
        }
        return;
    }
    if (restoreStatusEl) {
        restoreStatusEl.textContent = `${automationName} completed`;
    }
};

const statusLabel = (status: AutomationItem['status']): string => {
    if (status === 'ready') {return 'Ready to run';}
    if (status === 'needs_review') {return 'Needs review';}
    if (status === 'broken') {return 'Broken dependency';}
    return 'Not checked yet';
};

const renderAutomationList = (items: AutomationItem[]) => {
    if (!restoreListEl) {return;}
    restoreListEl.innerHTML = '';
    const automations = [...items].sort((left, right) => left.name.localeCompare(right.name));
    if (!automations.length) {
        const empty = document.createElement('div');
        empty.className = 'empty';
        empty.textContent = '还没有进阶自动化。你可以先点上方“开始录制练习”；保存的网页录制请到助手的“我的录制”查看。';
        restoreListEl.appendChild(empty);
        return;
    }
    automations.forEach((item) => {
        const row = document.createElement('div');
        row.className = 'restore-item';

        const meta = document.createElement('div');
        meta.className = 'restore-meta';
        const title = document.createElement('strong');
        title.textContent = item.name;
        const entry = document.createElement('div');
        if (item.status === 'ready') {entry.className = 'state-ready';}
        entry.textContent = statusLabel(item.status);
        meta.append(title);
        if (item.description && item.description !== item.name) {
            const description = document.createElement('div');
            description.textContent = item.description;
            meta.append(description);
        }
        meta.append(entry);

        const actions = document.createElement('div');
        actions.className = 'row';

        const runBtn = document.createElement('button');
        runBtn.className = 'primary';
        runBtn.textContent = 'Run';
        runBtn.disabled = item.status === 'broken';
        runBtn.addEventListener('click', () => {
            void runAutomation(item.name);
        });
        actions.append(runBtn);
        row.append(meta, actions);
        restoreListEl.appendChild(row);
    });
};

const refreshAutomationList = async () => {
    if (restoreStatusEl) {restoreStatusEl.textContent = 'Loading…';}
    const result = await sendAction<ProductLibrarySummary>(
        'agent.product',
        {verb: 'librarySummary'},
        {sessionWorkspace: true},
    );
    if (!result.ok) {
        if (restoreStatusEl) {
            const errorMessage = result.error?.message ?? 'unknown';
            restoreStatusEl.textContent = `Load failed: ${errorMessage}`;
        }
        renderAutomationList([]);
        return;
    }
    const automations = result.data && Array.isArray(result.data.automations) ? result.data.automations : [];
    renderAutomationList(automations);
    if (restoreStatusEl) {restoreStatusEl.textContent = `${String(automations.length)} saved`;}
};

const connectAndRefresh = async (): Promise<BoundScope | null> => {
    setStatus('Connecting…');
    try {
        const bound = await ensureBoundToken();
        boundScope = bound;
        applyConnectedState();
        await refreshModelStatus(bound);
        await refreshAutomationList();
        return bound;
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        applyOfflineState(message);
        log('connection.failed', {message});
        return null;
    }
};

void (async () => {
    await connectAndRefresh();
    setInterval(() => {
        void (async () => {
            if (!boundScope) {
                await connectAndRefresh();
                return;
            }
            try {
                await sendHeartbeat(boundScope);
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                applyOfflineState(message);
                log('heartbeat.failed', {message});
            }
        })();
    }, 15_000);
})();
refreshRestoreBtn?.addEventListener('click', () => {
    void connectAndRefresh();
});
modelSettingsBtn?.addEventListener('click', () => {
    void (async () => {
        const bound = boundScope ?? await connectAndRefresh();
        if (!bound) {return;}
        await refreshModelStatus(bound, true);
        modelSetupEl?.scrollIntoView({behavior: 'smooth', block: 'start'});
    })();
});
saveModelSetupBtn?.addEventListener('click', () => {void saveModelSetup();});
testModelSetupBtn?.addEventListener('click', () => {void testModelSetup();});
document.getElementById('configureAi')?.addEventListener('click', () => {modelSettingsBtn?.click();});

document.getElementById('skipModelSetup')?.addEventListener('click', () => {
    if (modelSetupEl) {modelSetupEl.hidden = true;}
    document.getElementById('welcome')?.scrollIntoView({block: 'start'});
});
const openTargetWebsite = async (url: string, mode: 'record' | 'ai'): Promise<void> => {
    const bound = boundScope ?? await connectAndRefresh();
    if (!bound) {throw new Error(offlineCopy);}
    const config = await readSessionConfig();
    await chrome.storage.local.set({rpaOnboardingIntent: {url, mode, workspace: config.workspaceName, createdAt: Date.now()}});
    const opened = await chrome.runtime.sendMessage<{type:string;url:string}, {ok?:boolean;error?:string}>({type:'rpa.product.openTarget',url});
    if (opened.ok !== true) {throw new Error(opened.error ?? '无法打开新标签页，请重试。');}
    const status = document.getElementById('welcomeStatus');
    if (status) {status.textContent = '已在新标签页打开网站；此首页会保留。';}
};

const showWelcomeError = (error: unknown): void => {
    const status = document.getElementById('welcomeStatus');
    if (status) {status.textContent = error instanceof Error ? error.message : String(error);}
};
const bindLocalRecordingPage = (buttonId: string, path: string): void => {
    document.getElementById(buttonId)?.addEventListener('click', () => {
        void (async () => {
            try {
                const config = await readSessionConfig();
                await openTargetWebsite('http://127.0.0.1:' + String(config.wsPort) + path, 'record');
            } catch (error) {showWelcomeError(error);}
        })();
    });
};
bindLocalRecordingPage('openPractice', '/rpa-practice');
bindLocalRecordingPage('openOrderDemo', '/rpa-demo');
bindLocalRecordingPage('openResearchDemo', '/rpa-demo/research');
document.getElementById('openWebsite')?.addEventListener('submit', (event) => {
    event.preventDefault();
    void (async () => {
        const button = document.getElementById('openWebsiteBtn') as HTMLButtonElement | null;
        try {
            const input = document.getElementById('websiteUrl') as HTMLInputElement;
            const raw = input.value.trim();
            if (!raw) {throw new Error('请先粘贴目标网站的网址。');}
            const candidate = /^[a-z][a-z0-9+.-]*:/iu.test(raw) && !/^[\w.-]+:\d+(?:\/|$)/u.test(raw) ? raw : 'https://' + raw;
            let url: URL;
            try {url = new URL(candidate);} catch {throw new Error('网址格式不正确，请输入完整的 http:// 或 https:// 网址。');}
            if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {throw new Error('请使用普通的 http:// 或 https:// 网页地址，在打开网站后再登录。');}
            if (button) {button.disabled = true;}
            const mode = (document.getElementById('websiteMode') as HTMLSelectElement).value === 'ai' ? 'ai' : 'record';
            await openTargetWebsite(url.href, mode);
        } catch (error) {showWelcomeError(error); if (button) {button.disabled = false;}}
    })();
});
