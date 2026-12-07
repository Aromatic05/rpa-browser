import test from 'node:test';
import assert from 'node:assert/strict';
import {
    activeDocumentKind,
    clickAction,
    clickTab,
    flush,
    idleView,
    keydown,
    libraryView,
    mount,
    openPanel,
    runningTask,
    runningView,
    tabLabels,
    waitingView,
} from './harness.js';
import {EMPTY_WORKBENCH_PRESENTATION} from '../presentation.js';
import {productFailed, productFault} from '@rpa/shared/product';

test('the right-docked workbench starts open and collapse returns to the launcher', () => {
    const fixture = mount(idleView());
    try {
        assert.equal(fixture.panel.hidden, false, 'the product opens directly into the Workbench');
        assert.equal(fixture.launcher.hidden, true, 'launcher is only a collapsed-state affordance');
        assert.equal(fixture.panel.style.width, '360px', 'responsive default width fits 1024px viewport cleanly');

        const collapse = fixture.shadow.querySelector('[data-rpa-product-action="collapse-panel"]') as HTMLButtonElement;
        assert.ok(collapse, 'collapse is a visible chrome control');
        collapse.click();
        assert.equal(fixture.panel.hidden, true, 'collapse hides the panel');
        assert.equal(fixture.launcher.hidden, false, 'collapse restores the launcher');
        assert.ok(fixture.launcher.querySelector('.rpa-launcher-open-icon'), 'collapsed launcher uses a directional Workbench-open glyph, not a Script file glyph');
        fixture.launcher.click();
        assert.equal(fixture.panel.hidden, false, 'launcher restores the same Workbench context');
    } finally {
        fixture.cleanup();
    }
});

test('waiting launcher uses an attention dot and never fabricates a numeric count', () => {
    const fixture = mount(waitingView({
        kind: 'approval',
        interactionToken: 'tok-launcher',
        effectName: 'Submit order',
        risk: 'irreversible',
    }));
    try {
        clickAction(fixture, 'collapse-panel');
        assert.equal(fixture.launcher.hidden, false);
        assert.ok(fixture.shadow.querySelector('.rpa-launcher-dot--waiting'));
        assert.equal(fixture.shadow.querySelector('.rpa-launcher-badge'), null, 'no real count means no numeric badge');
        assert.equal(fixture.launcher.getAttribute('aria-label'), 'Agent needs your input');
    } finally {
        fixture.cleanup();
    }
});

test('the shell is a document workbench: pinned Script and Chat tabs, no page-router navigation', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        assert.deepEqual(tabLabels(fixture), ['Script · Untitled', 'Chat']);
        assert.equal(activeDocumentKind(fixture), 'chat', 'Chat is the default active document');
        assert.equal(fixture.shadow.querySelector('.rpa-nav'), null, 'the old Home/Task/Library/History nav is gone');
        assert.equal(
            fixture.shadow.querySelector('[data-rpa-product-tab="script"] .rpa-tab-close'),
            null,
            'pinned core documents have no close control',
        );
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="open-palette"]'), '`+` opens resources');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="workbench-menu"]'), '`⋯` holds low-frequency options');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-composer]'), 'the shared composer is part of the shell');
    } finally {
        fixture.cleanup();
    }
});

test('browser-reserved document shortcuts are unassigned by default while Ctrl/Cmd+P still opens Quick Open', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        keydown(fixture, '1', { ctrl: true });
        assert.equal(activeDocumentKind(fixture), 'chat', 'Ctrl+1 stays owned by the browser');
        keydown(fixture, '2', { ctrl: true });
        assert.equal(activeDocumentKind(fixture), 'chat', 'Ctrl+2 stays owned by the browser');
        keydown(fixture, 'p', { meta: true });
        assert.ok(fixture.shadow.querySelector('.rpa-palette'));
        assert.equal(activeDocumentKind(fixture), 'chat', 'Quick Open overlays the active document instead of replacing it');
        keydown(fixture, 'p', { meta: true });
        assert.ok(fixture.shadow.querySelector('.rpa-palette'), 'repeating Quick Open keeps the focused command surface open');
        keydown(fixture, 'Escape');
        assert.equal(fixture.shadow.querySelector('.rpa-palette'), null);
        assert.equal(activeDocumentKind(fixture), 'chat');
    } finally {
        fixture.cleanup();
    }
});

test('Annotate overlay renders an unsupported-page ProductFault instead of leaving Open Annotator silent', () => {
    const fixture = mount(libraryView());
    try {
        openPanel(fixture);
        clickAction(fixture, 'open-palette');
        const filter = fixture.shadow.querySelector('[data-rpa-product-field="palette-filter"]') as HTMLInputElement;
        filter.value = '>annotate';
        filter.dispatchEvent(new fixture.dom.window.Event('input', {bubbles: true}));
        (fixture.shadow.querySelector('[data-rpa-product-palette-item="command:annotate-page"]') as HTMLButtonElement).click();
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="open-annotator"]'));

        fixture.handle.setView({
            ...libraryView(),
            startFault: productFault({
                code: 'ERR_UNSUPPORTED',
                category: 'unsupported',
                message: 'Authoring tools are not available on this page.',
                owner: 'authoring',
                retryable: false,
                suggestedActions: [],
            }),
        });

        const panelText = fixture.panel.textContent;
        assert.match(panelText, /Annotator unavailable/u);
        assert.match(panelText, /Authoring tools are not available on this page\./u);
    } finally {
        fixture.cleanup();
    }
});

test('Annotate overlay renders a failed mutation ProductOperation without internal Action metadata', () => {
    const base = libraryView();
    const fixture = mount({
        ...base,
        activity: {...base.activity, kind: 'annotate', phase: 'active'},
        authoring: {
            annotate: {
                active: true,
                canvasOpen: true,
                dirty: false,
                operation: productFailed(productFault({
                    code: 'ERR_BAD_STATE',
                    category: 'precondition',
                    message: 'This product action is not valid in the current state.',
                    owner: 'authoring',
                    retryable: false,
                    suggestedActions: [],
                })),
            },
        },
    });
    try {
        openPanel(fixture);
        const text = fixture.panel.textContent;
        assert.match(text, /Action could not be completed/u);
        assert.match(text, /This product action is not valid in the current state\./u);
        assert.equal(text.includes('ERR_BAD_STATE'), false);
        assert.equal(text.includes('entity_rules.annotator'), false);
    } finally {
        fixture.cleanup();
    }
});

test('a reachable custom binding switches by MRU while drag reorder changes only tab order', async () => {
    const writes: Array<{order: readonly string[]; pinned: readonly string[]}> = [];
    const fixture = mount(idleView(), {
        presentation: {
            read: async () => ({...EMPTY_WORKBENCH_PRESENTATION, tabs: {order: ['script', 'chat'], pinned: []}}),
            write: async (preferences) => {writes.push(preferences.tabs);},
        },
        keybindings: {
            read: async () => ({'workbench.previousDocument': 'Mod+Shift+M'}),
            write: async () => undefined,
        },
    });
    try {
        await flush();
        openPanel(fixture);
        fixture.handle.setView({
            ...idleView(),
            history: [{taskId: 'task-order', outcome: 'completed', title: 'Ordered run', endedAt: 5000}],
            historyDetail: runningTask({taskId: 'task-order', status: 'completed', title: 'Ordered run'}),
        });
        assert.deepEqual(tabLabels(fixture), ['Script · Untitled', 'Chat', 'Ordered run']);

        clickTab(fixture, 'script');
        clickTab(fixture, 'chat');
        keydown(fixture, 'm', {ctrl: true, shift: true});
        assert.equal(activeDocumentKind(fixture), 'script', 'MRU switches to the previously used document');
        keydown(fixture, 'm', {ctrl: true, shift: true});
        assert.equal(activeDocumentKind(fixture), 'chat', 'a second MRU switch toggles back');

        const source = fixture.shadow.querySelector('[data-rpa-product-tab="run:task-order"]') as HTMLElement;
        source.dispatchEvent(new fixture.dom.window.MouseEvent('dragstart', {bubbles: true, cancelable: true}));
        fixture.handle.setWorkbenchSnapshot({
            workspace: 'ws-1',
            modelConfigured: true,
            defaultChatId: 'chat-1',
            chats: [],
            activeTurns: [],
            runs: [],
        });
        const sourceAfterRefresh = fixture.shadow.querySelector('[data-rpa-product-tab="run:task-order"]') as HTMLElement;
        assert.equal(sourceAfterRefresh, source, 'background refresh keeps the dragged tab node and drag transaction owner');
        const target = fixture.shadow.querySelector('[data-rpa-product-tab="chat"]') as HTMLElement;
        target.dispatchEvent(new fixture.dom.window.MouseEvent('dragover', {bubbles: true, cancelable: true, clientX: 0}));
        target.dispatchEvent(new fixture.dom.window.MouseEvent('drop', {bubbles: true, cancelable: true, clientX: 0}));
        source.dispatchEvent(new fixture.dom.window.MouseEvent('dragend', {bubbles: true}));
        assert.deepEqual(tabLabels(fixture), ['Script · Untitled', 'Ordered run', 'Chat']);
        assert.equal(activeDocumentKind(fixture), 'chat', 'reorder never changes the active document');
        await flush();
        assert.deepEqual(writes.at(-1)?.order, ['script', 'run:task-order', 'chat'], 'drag order is persisted independently from MRU');

        keydown(fixture, 'm', {ctrl: true, shift: true});
        assert.equal(activeDocumentKind(fixture), 'script', 'MRU is unchanged by tab drag order');
    } finally {
        fixture.cleanup();
    }
});

test('a reachable custom close binding closes on-demand documents while browser Mod+W remains unowned', async () => {
    const fixture = mount(idleView(), {keybindings: {
        read: async () => ({'workbench.closeDocument': 'Mod+Shift+K'}),
        write: async () => undefined,
    }});
    try {
        await flush();
        openPanel(fixture);
        keydown(fixture, 'w', {ctrl: true});
        assert.deepEqual(tabLabels(fixture), ['Script · Untitled', 'Chat'], 'Ctrl+W stays owned by the browser');

        fixture.handle.setView({
            ...idleView(),
            history: [{taskId: 'task-old', outcome: 'completed', title: 'Weekly invoice run', endedAt: 5000}],
            historyDetail: runningTask({taskId: 'task-old', status: 'completed', title: 'Weekly invoice run'}),
        });
        const runTab = fixture.shadow.querySelector('[data-rpa-product-tab="run:task-old"]') as HTMLElement;
        assert.ok(runTab);
        runTab.click();
        keydown(fixture, 'w', {meta: true});
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-tab="run:task-old"]'), 'Cmd+W does not enter the content Workbench');
        keydown(fixture, 'k', {meta: true, shift: true});
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-tab="run:task-old"]'), null, 'custom reachable binding closes the active on-demand tab');
        assert.deepEqual(tabLabels(fixture), ['Script · Untitled', 'Chat']);
    } finally {
        fixture.cleanup();
    }
});

test('tabs translate vertical wheel motion into horizontal scrolling and always reveal the active tab', () => {
    const fixture = mount(idleView());
    const prototype = fixture.dom.window.HTMLElement.prototype;
    const originalScrollIntoView = Object.getOwnPropertyDescriptor(prototype, 'scrollIntoView');
    let revealed: string | undefined;
    prototype.scrollIntoView = function scrollIntoView(): void {
        revealed = this.dataset.rpaProductTab;
    };
    try {
        openPanel(fixture);
        clickTab(fixture, 'script');
        assert.equal(revealed, 'script', 'active tab is explicitly revealed after activation');
        const scroller = fixture.shadow.querySelector('.rpa-tabs-scroll') as HTMLElement;
        const bar = fixture.shadow.querySelector('.rpa-tabs') as HTMLElement;
        assert.equal(scroller.getAttribute('role'), 'group', 'document tabs and their sibling controls form one labelled group');
        assert.equal(bar.getAttribute('role'), null, 'tab chrome buttons remain outside the document group');
        const activeTab = fixture.shadow.querySelector('[data-rpa-product-tab="script"] .rpa-tab-activate') as HTMLButtonElement;
        assert.equal(activeTab.getAttribute('aria-current'), 'page', 'the activation control exposes the current document');
        assert.equal(activeTab.title, 'Script · Untitled', 'tab identity remains available as a full tooltip when the strip overflows');
        scroller.scrollLeft = 12;
        const wheel = new fixture.dom.window.WheelEvent('wheel', {deltaY: 40, bubbles: true, cancelable: true});
        scroller.dispatchEvent(wheel);
        assert.equal(scroller.scrollLeft, 52);
        assert.equal(wheel.defaultPrevented, true);
        revealed = undefined;
        fixture.handle.setView(runningView());
        const afterRefresh = fixture.shadow.querySelector('.rpa-tabs-scroll') as HTMLElement;
        assert.equal(afterRefresh, scroller, 'background refresh keeps the tab scroller node mounted');
        assert.equal(afterRefresh.scrollLeft, 52, 'background refresh preserves user horizontal tab scrolling');
        assert.equal(revealed, undefined, 'unchanged active tab is not forcibly revealed on every background refresh');
    } finally {
        if (originalScrollIntoView) {
            Object.defineProperty(prototype, 'scrollIntoView', originalScrollIntoView);
        } else {
            Reflect.deleteProperty(prototype, 'scrollIntoView');
        }
        fixture.cleanup();
    }
});

test('host, launcher and panel all carry the snapshot-ignore attribute', () => {
    const fixture = mount(idleView());
    try {
        assert.equal(fixture.host.getAttribute('data-rpa-snapshot-ignore'), 'true');
        assert.equal(fixture.launcher.getAttribute('data-rpa-snapshot-ignore'), 'true');
        assert.equal(fixture.panel.getAttribute('data-rpa-snapshot-ignore'), 'true');
    } finally {
        fixture.cleanup();
    }
});

test('Escape closes only the top transient surface and never bare-collapses the Workbench', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        clickAction(fixture, 'open-palette');
        assert.ok(fixture.shadow.querySelector('.rpa-palette'));
        assert.equal(activeDocumentKind(fixture), 'chat');
        keydown(fixture, 'Escape');
        assert.equal(fixture.shadow.querySelector('.rpa-palette'), null, 'Escape closes the top overlay');
        assert.equal(fixture.panel.hidden, false, 'panel is still open');
        keydown(fixture, 'Escape');
        assert.equal(fixture.panel.hidden, false, 'bare Escape does not collapse the Workbench');
        keydown(fixture, 'Escape');
        assert.equal(fixture.panel.hidden, false, 'repeated bare Escape remains a no-op for panel visibility');
    } finally {
        fixture.cleanup();
    }
});

test('global shortcuts ignore page editables and IME composition', async () => {
    const fixture = mount(idleView(), {keybindings: {
        read: async () => ({'workbench.quickOpen': 'Alt+Q'}),
        write: async () => undefined,
    }});
    try {
        await flush();
        openPanel(fixture);
        const pageInput = fixture.dom.window.document.createElement('input');
        fixture.dom.window.document.body.append(pageInput);
        pageInput.focus();
        pageInput.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 'q', altKey: true, bubbles: true, cancelable: true, composed: true,
        }));
        assert.equal(fixture.shadow.querySelector('.rpa-palette'), null, 'page input owns its key event');

        fixture.dom.window.document.body.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 'q', altKey: true, bubbles: true, cancelable: true, composed: true, isComposing: true,
        }));
        assert.equal(fixture.shadow.querySelector('.rpa-palette'), null, 'IME composition never enters the global command router');

        fixture.dom.window.document.body.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 'q', altKey: true, bubbles: true, cancelable: true, composed: true,
        }));
        assert.ok(fixture.shadow.querySelector('.rpa-palette'), 'the same reachable binding works outside editable/composition ownership');
    } finally {
        fixture.cleanup();
    }
});

test('tab context menu Escape closes the menu, restores focus, and never collapses the Workbench', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        const trigger = fixture.shadow.querySelector('[data-rpa-product-tab="chat"] .rpa-tab-activate') as HTMLButtonElement;
        trigger.focus();
        trigger.dispatchEvent(new fixture.dom.window.MouseEvent('contextmenu', {
            bubbles: true, cancelable: true, clientX: 10, clientY: 10,
        }));
        assert.ok(fixture.shadow.querySelector('.rpa-context-menu'));
        fixture.dom.window.document.dispatchEvent(new fixture.dom.window.KeyboardEvent('keydown', {
            key: 'Escape', bubbles: true, cancelable: true,
        }));
        assert.equal(fixture.shadow.querySelector('.rpa-context-menu'), null);
        assert.equal(fixture.panel.hidden, false, 'context-menu Escape never falls through to panel collapse');
        assert.equal(fixture.shadow.activeElement, trigger, 'closing the context menu returns focus to its trigger');
    } finally {
        fixture.cleanup();
    }
});

test('resize clamp keeps the panel within 360-820 without a backend resize command', () => {
    const fixture = mount(idleView(), { initialWidth: 4000 });
    try {
        openPanel(fixture);
        assert.equal(fixture.panel.style.width, '820px', 'initial width is clamped to the maximum');

        const handle = fixture.shadow.querySelector('[data-rpa-product-resize]') as HTMLElement;
        handle.dispatchEvent(
            new fixture.dom.window.MouseEvent('pointerdown', { clientX: 1000, bubbles: true, cancelable: true }),
        );
        // Dragging the left edge further left widens the panel.
        fixture.dom.window.dispatchEvent(new fixture.dom.window.MouseEvent('pointermove', { clientX: 10, bubbles: true }));
        assert.equal(fixture.panel.style.width, '820px', 'max clamp holds during drag');
        // Dragging it right narrows the panel.
        fixture.dom.window.dispatchEvent(new fixture.dom.window.MouseEvent('pointermove', { clientX: 3000, bubbles: true }));
        assert.equal(fixture.panel.style.width, '360px', 'min clamp holds during drag');
        fixture.dom.window.dispatchEvent(new fixture.dom.window.MouseEvent('pointerup', { bubbles: true }));
        assert.equal(fixture.calls.some((call) => call.name === 'resize'), false, 'resize is shell-owned presentation state');
    } finally {
        fixture.cleanup();
    }
});

test('on-demand tabs can be pinned and pinned tabs refuse to close', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        fixture.handle.setView({
            ...idleView(),
            history: [{ taskId: 'task-old', outcome: 'completed', title: 'Weekly invoice run', endedAt: 5000 }],
            historyDetail: runningTask({ taskId: 'task-old', status: 'completed', title: 'Weekly invoice run' }),
        });
        const pin = fixture.shadow.querySelector('[data-rpa-product-tab-pin="run:task-old"]') as HTMLButtonElement;
        assert.ok(pin, 'run tabs expose a pin control');
        pin.click();
        const pinned = fixture.shadow.querySelector('[data-rpa-product-tab-pin="run:task-old"]') as HTMLButtonElement;
        assert.equal(pinned.getAttribute('aria-pressed'), 'true');
        assert.equal(
            fixture.shadow.querySelector('[data-rpa-product-tab-close="run:task-old"]'),
            null,
            'pinned tabs no longer offer close',
        );
    } finally {
        fixture.cleanup();
    }
});

test('tab context menu exposes copy name and persists pin state through the same tab model', async () => {
    const copied: string[] = [];
    const writes: Array<{order: readonly string[]; pinned: readonly string[]}> = [];
    const fixture = mount(idleView(), {presentation: {
        read: async () => ({...EMPTY_WORKBENCH_PRESENTATION, tabs: {order: ['script', 'chat'], pinned: []}}),
        write: async (preferences) => {writes.push(preferences.tabs);},
    }});
    Object.defineProperty(fixture.dom.window.navigator, 'clipboard', {
        configurable: true,
        value: {writeText: async (text: string) => {copied.push(text);}},
    });
    try {
        await flush();
        openPanel(fixture);
        fixture.handle.setView({
            ...idleView(),
            history: [{taskId: 'task-menu', outcome: 'completed', title: 'Context run', endedAt: 5000}],
            historyDetail: runningTask({taskId: 'task-menu', status: 'completed', title: 'Context run'}),
        });
        const tab = fixture.shadow.querySelector('[data-rpa-product-tab="run:task-menu"]') as HTMLElement;
        tab.dispatchEvent(new fixture.dom.window.MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 40, clientY: 30}));
        const menu = fixture.shadow.querySelector('.rpa-context-menu') as HTMLElement;
        assert.ok(menu);
        assert.match(menu.textContent, /Open/);
        assert.match(menu.textContent, /Copy Name/);
        assert.match(menu.textContent, /Pin/);
        assert.match(menu.textContent, /Close/);
        const copyName = Array.from(menu.querySelectorAll('button')).find((button) => button.textContent === 'Copy Name') as HTMLButtonElement;
        copyName.click();
        await flush();
        assert.deepEqual(copied, ['Context run']);

        tab.dispatchEvent(new fixture.dom.window.MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 40, clientY: 30}));
        const pinMenu = fixture.shadow.querySelector('.rpa-context-menu') as HTMLElement;
        const pin = Array.from(pinMenu.querySelectorAll('button')).find((button) => button.textContent === 'Pin') as HTMLButtonElement;
        pin.click();
        assert.equal(fixture.shadow.querySelector('.rpa-context-menu'), null);
        assert.equal(
            fixture.shadow.querySelector('[data-rpa-product-tab-pin="run:task-menu"]')?.getAttribute('aria-pressed'),
            'true',
        );
        await flush();
        assert.deepEqual(writes.at(-1)?.pinned, ['run:task-menu'], 'pin preference is persisted without changing runtime existence');
    } finally {
        fixture.cleanup();
    }
});

test('symbol-first chrome stays text-free on the English-only product surface', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        const collapse = fixture.shadow.querySelector('[data-rpa-product-action="collapse-panel"]');
        assert.equal(collapse?.textContent, '');
    } finally {
        fixture.cleanup();
    }
});

test('the disconnected state keeps the last-known projection with a truthful banner', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        fixture.handle.setView({ ...idleView(), connection: 'disconnected' });
        const banner = fixture.shadow.querySelector('.rpa-connection-banner') as HTMLElement;
        assert.equal(banner.hidden, false, 'disconnected banner appears');
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- textContent is nullish per lib.dom
        assert.match(banner.textContent ?? '', /last known state/);
        clickAction(fixture, 'reconnect');
        assert.deepEqual(fixture.calls.at(-1), { name: 'reconnect', args: [] });
    } finally {
        fixture.cleanup();
    }
});

test('Annotator canvas visibility controls panel collapse without ending the Annotate Activity', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        clickTab(fixture, 'script');
        assert.equal(activeDocumentKind(fixture), 'script');

        const annotateOpen = {
            ...idleView(),
            activity: {revision: 2, kind: 'annotate', phase: 'active', humanControl: 'none'},
            authoring: { annotate: { active: true, canvasOpen: true, dirty: false } },
        } as const;
        fixture.handle.setView(annotateOpen);
        assert.equal(fixture.panel.hidden, true, 'annotate capture takes over the page');

        fixture.handle.setView({
            ...annotateOpen,
            activity: {...annotateOpen.activity, revision: 3},
            authoring: {annotate: {active: true, canvasOpen: false, dirty: false}},
        });
        assert.equal(fixture.panel.hidden, false, 'closing only the canvas restores the Workbench');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="open-annotator"]'),
            'the same active Annotate Activity can reopen its canvas');
        assert.ok(fixture.shadow.querySelector('[data-rpa-product-action="close-annotator"]'),
            'ending the Activity remains a separate explicit action');

        fixture.handle.setView({
            ...annotateOpen,
            activity: {...annotateOpen.activity, revision: 4},
        });
        assert.equal(fixture.panel.hidden, true, 'reopening the canvas collapses the Workbench again');

        fixture.handle.setView(idleView());
        assert.equal(fixture.panel.hidden, false, 'ending the Activity also restores the panel');
        assert.equal(activeDocumentKind(fixture), 'script', 'the previous document is restored');
    } finally {
        fixture.cleanup();
    }
});

test('streaming updates never steal focus from the composer', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        const composer = fixture.shadow.querySelector('[data-rpa-product-composer]') as HTMLTextAreaElement;
        composer.focus();
        assert.equal(fixture.shadow.activeElement, composer);
        fixture.handle.setView(runningView());
        assert.equal(
            (fixture.shadow.activeElement as HTMLElement | null)?.getAttribute('data-rpa-product-composer'),
            'true',
            'composer focus survives an incoming projection',
        );
    } finally {
        fixture.cleanup();
    }
});
