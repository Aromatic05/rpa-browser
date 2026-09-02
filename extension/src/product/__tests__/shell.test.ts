import test from 'node:test';
import assert from 'node:assert/strict';
import {
    activeDocumentKind,
    clickAction,
    idleView,
    keydown,
    mount,
    openPanel,
    runningTask,
    runningView,
    tabLabels,
} from './harness.js';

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
        assert.deepEqual(tabLabels(fixture), ['Script', 'Chat']);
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
