import {createApp} from 'vue';
import css from './panel.css?inline';
import FloatingPanel from './FloatingPanel.vue';
import {
    createFloatingController,
    type FloatingController,
    type FloatingUIHandle,
    type FloatingUIOptions,
} from './controller.js';
import {mountCheckpointRecorderUI} from '../checkpoint/mount.js';
import {mountEntityRulesBrowserUI} from '../entity_rules/mount.js';

export type {FloatingUIHandle, FloatingUIOptions};

export const ROOT_ID = 'rpa-floating-panel';

const noOpHandle = (): FloatingUIHandle => ({
    unmount: () => undefined,
    scheduleRefresh: () => undefined,
    onPageChanged: () => undefined,
    setPageWorkspace: () => undefined,
    setAnnotatorDebugState: () => undefined,
});

const mountPagePanel = (opts: FloatingUIOptions, doc: Document): {controller: FloatingController; app: ReturnType<typeof createApp>; host: HTMLDivElement} => {
    const manifest = chrome.runtime.getManifest();
    const buildId = manifest.version_name ?? manifest.version;
    const host = doc.createElement('div');
    host.id = ROOT_ID;
    host.setAttribute('data-rpa-panel', 'true');
    host.setAttribute('data-rpa-snapshot-ignore', 'true');
    host.style.position = 'fixed';
    host.style.top = '16px';
    host.style.right = '16px';
    host.style.zIndex = '2147483647';
    host.style.pointerEvents = 'none';
    const shadow = host.attachShadow({mode: 'open'});
    const style = doc.createElement('style');
    style.textContent = css;
    const appRoot = doc.createElement('div');
    shadow.append(style, appRoot);
    const controller = createFloatingController(opts, {
        mountCheckpointRecorderUI: (options) => mountCheckpointRecorderUI(
            options as Parameters<typeof mountCheckpointRecorderUI>[0],
        ),
        mountEntityRulesBrowserUI: (options) => mountEntityRulesBrowserUI(
            options as Parameters<typeof mountEntityRulesBrowserUI>[0],
        ),
        confirmPrune: (message) => doc.defaultView?.confirm(message) ?? false,
        copyText: async (value) => {
            await doc.defaultView?.navigator.clipboard.writeText(value);
        },
        createTab: () => {
            void chrome.tabs.create({});
        },
    });
    controller.setPageInfo({url: doc.location.href, title: doc.title, buildId});
    const app = createApp(FloatingPanel, {
        view: controller.view,
        actions: controller.actions,
        agentHandlers: controller.agentHandlers,
    });
    app.mount(appRoot);
    controller.mountSubPanels({
        checkpointLaunchers: appRoot.querySelector('[data-rpa-checkpoint-launchers="true"]'),
        checkpointSurface: appRoot.querySelector('[data-rpa-checkpoint-surface="true"]'),
        entityRulesLaunchers: appRoot.querySelector('[data-rpa-entity-rules-launchers="true"]'),
        entityRulesSurface: appRoot.querySelector('[data-rpa-entity-rules-surface="true"]'),
        pageUrl: () => doc.location.href,
    });
    doc.documentElement.appendChild(host);
    return {controller, app, host};
};

export const mountFloatingUI = (opts: FloatingUIOptions): FloatingUIHandle => {
    if (document.getElementById(ROOT_ID)) {
        return noOpHandle();
    }
    const mounted = mountPagePanel(opts, document);
    return {
        unmount: () => {
            mounted.controller.unmount();
            mounted.app.unmount();
            mounted.host.remove();
        },
        scheduleRefresh: mounted.controller.scheduleRefresh,
        onPageChanged: mounted.controller.onPageChanged,
        setPageWorkspace: mounted.controller.setPageWorkspace,
        setAnnotatorDebugState: mounted.controller.setAnnotatorDebugState,
    };
};
