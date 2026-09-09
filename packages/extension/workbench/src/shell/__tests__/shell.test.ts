import test from 'node:test';
import assert from 'node:assert/strict';
import {
    activeDocumentKind,
    clickAction,
    clickTab,
    flush,
    idleView,
    keydown,
    mount,
    openPanel,
    runningTask,
    runningView,
    tabLabels,
} from './harness.js';
import {EMPTY_WORKBENCH_PRESENTATION} from '../presentation.js';

test('the right-docked workbench starts open and collapse returns to the launcher', () => {
    const fixture = mount(idleView());
    try {
        assert.equal(fixture.panel.hidden, false, 'the product opens directly into the Workbench');
        assert.equal(fixture.launcher.hidden, true, 'launcher is only a collapsed-state affordance');
        assert.equal(fixture.panel.style.width, '520px', 'default width leaves useful IDE space');

        const collapse = fixture.shadow.querySelector('[data-rpa-product-action="collapse-panel"]') as HTMLButtonElement;
        assert.ok(collapse, 'collapse is a visible chrome control');
        collapse.click();
        assert.equal(fixture.panel.hidden, true, 'collapse hides the panel');
        assert.equal(fixture.launcher.hidden, false, 'collapse restores the launcher');
        fixture.launcher.click();
        assert.equal(fixture.panel.hidden, false, 'launcher restores the same Workbench context');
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

test('Ctrl/Cmd+1 and Ctrl/Cmd+2 activate Script and Chat; Ctrl/Cmd+P opens Quick Open over the active document', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        keydown(fixture, '1', { ctrl: true });
        assert.equal(activeDocumentKind(fixture), 'script');
        keydown(fixture, '2', { ctrl: true });
        assert.equal(activeDocumentKind(fixture), 'chat');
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

test('Ctrl/Cmd+Tab switches by MRU while drag reorder changes only tab order', async () => {
    const writes: Array<{order: readonly string[]; pinned: readonly string[]}> = [];
    const fixture = mount(idleView(), {presentation: {
        read: async () => ({...EMPTY_WORKBENCH_PRESENTATION, tabs: {order: ['script', 'chat'], pinned: []}}),
        write: async (preferences) => {writes.push(preferences.tabs);},
    }});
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
        keydown(fixture, 'Tab', {ctrl: true});
        assert.equal(activeDocumentKind(fixture), 'script', 'MRU switches to the previously used document');
        keydown(fixture, 'Tab', {ctrl: true});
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

        keydown(fixture, 'Tab', {ctrl: true});
        assert.equal(activeDocumentKind(fixture), 'script', 'MRU is unchanged by tab drag order');
    } finally {
        fixture.cleanup();
    }
});

test('Ctrl/Cmd+W closes the active on-demand document but never the pinned Script/Chat documents', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        keydown(fixture, '1', {ctrl: true});
        keydown(fixture, 'w', {ctrl: true});
        assert.deepEqual(tabLabels(fixture), ['Script · Untitled', 'Chat'], 'pinned Script refuses keyboard close');

        fixture.handle.setView({
            ...idleView(),
            history: [{taskId: 'task-old', outcome: 'completed', title: 'Weekly invoice run', endedAt: 5000}],
            historyDetail: runningTask({taskId: 'task-old', status: 'completed', title: 'Weekly invoice run'}),
        });
        const runTab = fixture.shadow.querySelector('[data-rpa-product-tab="run:task-old"]') as HTMLElement;
        assert.ok(runTab);
        runTab.click();
        keydown(fixture, 'w', {meta: true});
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-tab="run:task-old"]'), null, 'Cmd+W closes the active on-demand tab');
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

test('Escape closes overlays first and only then collapses the workbench', () => {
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
        assert.equal(fixture.panel.hidden, false, 'focus restored to the composer is cleared before collapsing the Workbench');
        keydown(fixture, 'Escape');
        assert.equal(fixture.panel.hidden, true, 'the next Escape collapses the Workbench');
    } finally {
        fixture.cleanup();
    }
});

test('resize clamp keeps the panel within 360-820 and emits a resize intent', () => {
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
        assert.equal(fixture.calls.some((call) => call.name === 'resize'), true, 'resize intent fires on drag end');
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

test('symbol-first chrome stays text-free when locale changes', () => {
    const fixture = mount(idleView(), { locale: 'zh-CN' });
    try {
        openPanel(fixture);
        const collapse = fixture.shadow.querySelector('[data-rpa-product-action="collapse-panel"]');
        assert.equal(collapse?.textContent, '');
        fixture.handle.setLocale('en');
        const collapseEn = fixture.shadow.querySelector('[data-rpa-product-action="collapse-panel"]');
        assert.equal(collapseEn?.textContent, '');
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

test('entering Annotate auto-collapses the workbench and leaving restores the active document', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        keydown(fixture, '1', { ctrl: true });
        assert.equal(activeDocumentKind(fixture), 'script');

        fixture.handle.setView({
            ...idleView(),
            reservation: 'annotate',
            authoring: { annotate: { active: true, canvasOpen: true, dirty: false } },
        });
        assert.equal(fixture.panel.hidden, true, 'annotate capture takes over the page');

        fixture.handle.setView(idleView());
        assert.equal(fixture.panel.hidden, false, 'leaving annotate restores the panel');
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
