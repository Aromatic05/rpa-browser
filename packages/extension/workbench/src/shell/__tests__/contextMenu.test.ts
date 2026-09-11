import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {showContextMenu} from '../../ui/contextMenu.js';

test('context menu clamps to viewport, focuses enabled items, supports arrow navigation, and restores focus on Escape', async () => {
    const dom = new JSDOM('<!doctype html><html><body><button id="trigger">Open</button></body></html>');
    const document = dom.window.document;
    const trigger = document.querySelector('#trigger') as HTMLButtonElement;
    trigger.focus();
    Object.defineProperty(dom.window, 'innerWidth', {value: 200, configurable: true});
    Object.defineProperty(dom.window, 'innerHeight', {value: 120, configurable: true});
    const prototype = dom.window.HTMLElement.prototype;
    const originalRectDescriptor = Object.getOwnPropertyDescriptor(prototype, 'getBoundingClientRect');
    prototype.getBoundingClientRect = function (): DOMRect {
        return this.classList.contains('rpa-context-menu')
            ? new dom.window.DOMRect(0, 0, 80, 60)
            : new dom.window.DOMRect(0, 0, 0, 0);
    };
    const pressActive = (key: string): void => {
        const active = document.activeElement;
        assert.ok(active);
        active.dispatchEvent(new dom.window.KeyboardEvent('keydown', {key, bubbles: true, cancelable: true}));
    };
    let chosen = '';
    try {
        showContextMenu(trigger, new dom.window.MouseEvent('contextmenu', {
            bubbles: true, cancelable: true, clientX: 190, clientY: 110,
        }), [
            {label: 'Disabled', disabled: true, action: () => {chosen = 'disabled';}},
            {label: 'First', action: () => {chosen = 'first';}},
            {label: 'Second', action: () => {chosen = 'second';}},
        ]);
        await Promise.resolve();
        const menu = document.querySelector('.rpa-context-menu') as HTMLElement;
        assert.ok(menu);
        assert.ok(Number.parseFloat(menu.style.left) <= 116, 'menu avoids the viewport right edge');
        assert.ok(Number.parseFloat(menu.style.top) <= 56, 'menu avoids the viewport bottom edge');
        assert.equal(document.activeElement?.textContent, 'First', 'first enabled item receives focus');

        pressActive('ArrowDown');
        assert.equal(document.activeElement.textContent, 'Second');
        pressActive('Home');
        assert.equal(document.activeElement.textContent, 'First');
        pressActive('Enter');
        assert.equal(chosen, 'first');

        trigger.focus();
        showContextMenu(trigger, new dom.window.MouseEvent('contextmenu', {
            bubbles: true, cancelable: true, clientX: 20, clientY: 20,
        }), [{label: 'Only', action: () => undefined}]);
        await Promise.resolve();
        pressActive('Escape');
        await Promise.resolve();
        assert.equal(document.querySelector('.rpa-context-menu'), null);
        assert.equal(document.activeElement, trigger, 'Escape restores the trigger focus');
    } finally {
        if (originalRectDescriptor) {Object.defineProperty(prototype, 'getBoundingClientRect', originalRectDescriptor);}
        dom.window.close();
    }
});

test('context menu keyboard navigation reads focus from its closed ShadowRoot instead of document.activeElement', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>');
    const document = dom.window.document;
    const host = document.querySelector('#host') as HTMLElement;
    const shadow = host.attachShadow({mode: 'closed'});
    const trigger = document.createElement('button');
    trigger.textContent = 'Trigger';
    shadow.append(trigger);
    trigger.focus();

    try {
        showContextMenu(trigger, new dom.window.MouseEvent('contextmenu', {
            bubbles: true, cancelable: true, composed: true, clientX: 20, clientY: 20,
        }), [
            {label: 'First', action: () => undefined},
            {label: 'Second', action: () => undefined},
        ]);
        await Promise.resolve();
        assert.equal(document.activeElement, host, 'document sees only the closed shadow host');
        const firstActive = shadow.activeElement;
        assert.ok(firstActive);
        assert.equal(firstActive.textContent, 'First');

        firstActive.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
            key: 'ArrowDown', bubbles: true, cancelable: true, composed: true,
        }));
        const secondActive = shadow.activeElement;
        assert.ok(secondActive);
        assert.equal(secondActive.textContent, 'Second', 'ArrowDown advances from the actual shadow-root focused item');
    } finally {
        dom.window.close();
    }
});

test('context menu keeps a real pointer click inside a closed ShadowRoot long enough to run its action', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>');
    const document = dom.window.document;
    const host = document.querySelector('#host') as HTMLElement;
    const shadow = host.attachShadow({mode: 'closed'});
    const trigger = document.createElement('button');
    shadow.append(trigger);
    let chosen = false;

    try {
        showContextMenu(trigger, new dom.window.MouseEvent('contextmenu', {
            bubbles: true, cancelable: true, composed: true, clientX: 20, clientY: 20,
        }), [{label: 'Choose', action: () => {chosen = true;}}]);
        await Promise.resolve();
        const item = shadow.querySelector('.rpa-context-menu-item') as HTMLButtonElement;
        assert.ok(item);

        item.dispatchEvent(new dom.window.MouseEvent('pointerdown', {
            bubbles: true, cancelable: true, composed: true,
        }));
        assert.ok(shadow.querySelector('.rpa-context-menu'),
            'document outside-click handling must not remove a menu whose composed path is inside the closed shadow root');
        item.click();
        assert.equal(chosen, true);
        assert.equal(shadow.querySelector('.rpa-context-menu'), null);
    } finally {
        dom.window.close();
    }
});
