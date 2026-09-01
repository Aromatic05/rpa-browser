import test from 'node:test';
import assert from 'node:assert/strict';
import { footerText, idleView, mount, openPanel, runningView } from './harness.js';

test('launcher toggles the right-docked panel and an explicit collapse button returns to the launcher', () => {
    const fixture = mount(idleView());
    try {
        assert.equal(fixture.panel.hidden, true, 'panel starts collapsed');
        assert.equal(fixture.launcher.hidden, false, 'launcher starts visible');
        assert.equal(fixture.launcher.textContent.includes('Agent'), true, 'launcher explains what opens');

        openPanel(fixture);
        assert.equal(fixture.panel.hidden, false, 'panel opens on launcher click');
        assert.equal(fixture.launcher.hidden, true, 'launcher hides while the panel is open');
        assert.equal(fixture.panel.style.width, '400px', 'default width is 400px');

        const collapse = fixture.shadow.querySelector('[data-rpa-product-action="collapse-panel"]') as HTMLButtonElement;
        assert.ok(collapse);
        assert.equal(collapse.textContent, 'Collapse', 'collapse is a visible text control, not a cryptic glyph');
        collapse.click();
        assert.equal(fixture.panel.hidden, true, 'collapse hides the panel');
        assert.equal(fixture.launcher.hidden, false, 'collapse restores the launcher');
    } finally {
        fixture.cleanup();
    }
});

test('Simplified Chinese is available and can switch live without remounting', () => {
    const fixture = mount(idleView(), {locale: 'zh-CN'});
    try {
        assert.match(fixture.launcher.textContent, /智能体/);
        openPanel(fixture);
        assert.match(fixture.shadow.querySelector('.rpa-header')?.textContent ?? '', /智能体/);
        assert.match(footerText(fixture), /首页.*任务.*资源库.*历史/);
        const composer = fixture.shadow.querySelector('[data-rpa-product-composer]') as HTMLTextAreaElement;
        assert.equal(composer.placeholder, '描述你希望智能体完成的任务…');

        fixture.handle.setLocale('en');
        assert.match(fixture.shadow.querySelector('.rpa-header')?.textContent ?? '', /Agent/);
        assert.match(footerText(fixture), /Home.*Task.*Library.*History/);
        assert.equal(
            (fixture.shadow.querySelector('[data-rpa-product-composer]') as HTMLTextAreaElement).placeholder,
            'Describe what the agent should do…',
        );
    } finally {
        fixture.cleanup();
    }
});

test('top-level surfaces use one compact primary nav instead of Back plus tabs', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        const libraryNav = fixture.shadow.querySelector('[data-rpa-product-nav="library"]') as HTMLButtonElement;
        libraryNav.click();
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-action="back"]'), null);
        assert.equal(fixture.shadow.querySelectorAll('[data-rpa-product-nav]').length, 4);
        assert.match(fixture.shadow.querySelector('.rpa-header')?.textContent ?? '', /Library/);
        (fixture.shadow.querySelector('[data-rpa-product-nav="home"]') as HTMLButtonElement).click();
        assert.equal(fixture.body.dataset.rpaProductSurface, 'home');
    } finally {
        fixture.cleanup();
    }
});

test('Task owns Pause and Stop; the shell header only reports global task state', () => {
    const fixture = mount(runningView());
    try {
        openPanel(fixture);
        const header = fixture.shadow.querySelector('.rpa-header') as HTMLElement;
        const pause = fixture.shadow.querySelector('[data-rpa-product-action="pause-task"]') as HTMLButtonElement;
        const stop = fixture.shadow.querySelector('[data-rpa-product-action="stop"]') as HTMLButtonElement;
        assert.ok(pause, 'Pause is reachable from the Task surface');
        assert.ok(stop, 'Stop is reachable from the Task surface');
        assert.equal(header.querySelector('[data-rpa-product-action="pause-task"]'), null);
        assert.equal(header.querySelector('[data-rpa-product-action="stop"]'), null);
        assert.match(header.textContent, /Running/);
        const settings = header.querySelector('[data-rpa-product-action="model-settings"]') as HTMLButtonElement;
        assert.ok(settings, 'model settings stay reachable from ordinary surfaces');
        settings.click();
        assert.equal(fixture.calls.some((call) => call.name === 'openModelSettings'), true);
        pause.click();
        assert.equal(fixture.calls.some((call) => call.name === 'pauseTask'), true);
    } finally {
        fixture.cleanup();
    }
});

test('a user-paused task exposes Resume and Stop only on Task and never renders Working', () => {
    const fixture = mount(runningView({status: 'paused', resumable: true}));
    try {
        openPanel(fixture);
        const header = fixture.shadow.querySelector('.rpa-header') as HTMLElement;
        const resume = fixture.shadow.querySelector('[data-rpa-product-action="resume-task"]') as HTMLButtonElement;
        const stop = fixture.shadow.querySelector('[data-rpa-product-action="stop"]') as HTMLButtonElement;
        assert.ok(resume);
        assert.ok(stop);
        assert.equal(header.querySelector('[data-rpa-product-action="resume-task"]'), null);
        assert.equal(header.querySelector('[data-rpa-product-action="stop"]'), null);
        assert.equal(fixture.body.textContent.includes('Working…'), false);
        resume.click();
        assert.equal(fixture.calls.some((call) => call.name === 'resumeTask'), true);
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

test('compact footer navigation switches surfaces and Task is disabled while idle', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        const taskNav = fixture.shadow.querySelector('[data-rpa-product-nav="task"]') as HTMLButtonElement;
        assert.equal(taskNav.disabled, true, 'Task nav is disabled while idle');

        const libraryNav = fixture.shadow.querySelector('[data-rpa-product-nav="library"]') as HTMLButtonElement;
        libraryNav.click();
        assert.equal(fixture.body.dataset.rpaProductSurface, 'library');

        const historyNav = fixture.shadow.querySelector('[data-rpa-product-nav="history"]') as HTMLButtonElement;
        historyNav.click();
        assert.equal(fixture.body.dataset.rpaProductSurface, 'history');

        const homeNav = fixture.shadow.querySelector('[data-rpa-product-nav="home"]') as HTMLButtonElement;
        homeNav.click();
        assert.equal(fixture.body.dataset.rpaProductSurface, 'home');
    } finally {
        fixture.cleanup();
    }
});

test('developer disclosure is a separate confirmable slot, off by default', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        assert.equal(fixture.body.dataset.rpaProductSurface, 'home', 'product surface by default');
        const footer = fixture.shadow.querySelector('.rpa-footer') as HTMLElement;
        assert.equal(footer.hidden, false, 'footer remains available for primary navigation');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-dev-disclosure]'), null,
            'developer disclosure does not consume ordinary product space');

        const gear = fixture.shadow.querySelector('[data-rpa-product-dev]') as HTMLButtonElement;
        gear.click();
        assert.equal(footer.hidden, false, 'developer disclosure appears only after the user asks for it');
        assert.match(footerText(fixture), /Confirm enable/);
        assert.equal(fixture.body.dataset.rpaProductSurface, 'home', 'not enabled until confirmed');

        fixture.shadow
            .querySelector('[data-rpa-product-action="enable-dev"]')
            ?.dispatchEvent(new fixture.dom.window.MouseEvent('click', { bubbles: true }));
        assert.equal(fixture.body.dataset.rpaProductSurface, 'developer', 'body swaps to the developer surface');
        assert.match(footerText(fixture), /Developer mode: on/);
        assert.equal(fixture.calls.some((call) => call.name === 'openDeveloper'), true);

        const disable = fixture.shadow.querySelector('[data-rpa-product-action="disable-dev"]') as HTMLButtonElement;
        disable.click();
        assert.equal(fixture.body.dataset.rpaProductSurface, 'home', 'disabling restores the product surface');
        assert.equal(fixture.calls.some((call) => call.name === 'closeDeveloper'), true);
    } finally {
        fixture.cleanup();
    }
});

test('setView auto-routes from idle to the current task surface and back', () => {
    const fixture = mount(idleView());
    try {
        assert.equal(fixture.body.dataset.rpaProductSurface, 'home');
        fixture.handle.setView(runningView());
        assert.equal(fixture.body.dataset.rpaProductSurface, 'task');
        assert.equal(fixture.shadow.querySelector('[data-rpa-product-block="task-header"]') !== null, true);
        fixture.handle.setView(idleView());
        assert.equal(fixture.body.dataset.rpaProductSurface, 'home');
    } finally {
        fixture.cleanup();
    }
});

test('authoritative idle refreshes preserve focus in the task composer', () => {
    const fixture = mount(idleView());
    try {
        openPanel(fixture);
        const before = fixture.shadow.querySelector('[data-rpa-product-composer]') as HTMLTextAreaElement;
        assert.equal(fixture.shadow.activeElement, before, 'opening Home focuses the composer');
        fixture.handle.setView(idleView());
        const after = fixture.shadow.querySelector('[data-rpa-product-composer]') as HTMLTextAreaElement;
        assert.equal(fixture.shadow.activeElement, after, 'an authoritative refresh does not steal keyboard focus');
    } finally {
        fixture.cleanup();
    }
});

test('resize clamp keeps the panel within 320-520 and emits a resize intent', () => {
    const fixture = mount(idleView(), { initialWidth: 900 });
    try {
        openPanel(fixture);
        assert.equal(fixture.panel.style.width, '520px', 'width clamps to the maximum');
        const handle = fixture.shadow.querySelector('[data-rpa-product-resize]') as HTMLElement;
        handle.dispatchEvent(
            new fixture.dom.window.MouseEvent('pointerdown', { clientX: 100, bubbles: true, cancelable: true }),
        );
        fixture.dom.window.dispatchEvent(
            new fixture.dom.window.MouseEvent('pointermove', { clientX: 10, bubbles: true }),
        );
        assert.equal(fixture.panel.style.width, '520px', 'max clamp holds during drag');
        fixture.dom.window.dispatchEvent(
            new fixture.dom.window.MouseEvent('pointermove', { clientX: 3000, bubbles: true }),
        );
        fixture.dom.window.dispatchEvent(new fixture.dom.window.MouseEvent('pointerup', { bubbles: true }));
        assert.equal(fixture.panel.style.width, '320px', 'min clamp holds during drag');
        assert.equal(fixture.calls.some((call) => call.name === 'resize'), true);
    } finally {
        fixture.cleanup();
    }
});
