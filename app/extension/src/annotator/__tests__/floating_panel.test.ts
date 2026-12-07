import test from 'node:test';
import assert from 'node:assert/strict';
import {placeFloatingDock, placeFloatingPanel} from '../layout/floating_panel.js';

const panelRect = (position: {left: number; top: number}, width = 300, height = 240) => ({
    x: position.left,
    y: position.top,
    width,
    height,
});

const overlaps = (a: {x: number; y: number; width: number; height: number}, b: {x: number; y: number; width: number; height: number}) =>
    Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) &&
    Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);

test('floating editor chooses a visible position that avoids the selected target', () => {
    const target = {x: 420, y: 240, width: 140, height: 44};
    const position = placeFloatingPanel({
        target,
        viewport: {width: 1280, height: 720},
        panel: {width: 300, height: 240},
    });
    assert.equal(overlaps(panelRect(position), target), false);
    assert.ok(position.left >= 12);
    assert.ok(position.top >= 12);
});

test('floating editor stays inside a small viewport even when overlap is unavoidable', () => {
    const position = placeFloatingPanel({
        target: {x: 20, y: 20, width: 620, height: 420},
        viewport: {width: 680, height: 480},
        panel: {width: 300, height: 240},
    });
    assert.ok(position.left >= 12 && position.left <= 368);
    assert.ok(position.top >= 12 && position.top <= 228);
});

test('floating editor defaults to bottom-center without a target so top headers stay unobstructed', () => {
    assert.deepEqual(placeFloatingPanel({
        target: null,
        viewport: {width: 1000, height: 700},
        panel: {width: 300, height: 240},
    }), {left: 350, top: 448});
});

test('placeFloatingDock defaults to bottom-center with 16px margin and never covers top-left headers', () => {
    const pos = placeFloatingDock({
        viewport: {width: 1280, height: 720},
        panel: {width: 480, height: 48},
    });
    assert.deepEqual(pos, {left: 400, top: 656});
    const topLeftHeader = {x: 0, y: 0, width: 420, height: 64};
    assert.equal(overlaps(panelRect(pos, 480, 48), topLeftHeader), false);
});

test('placeFloatingDock clamps drag offsets safely within viewport bounds', () => {
    assert.deepEqual(placeFloatingDock({
        viewport: {width: 1280, height: 720},
        panel: {width: 400, height: 48},
        offset: {x: -1000, y: -1000},
    }), {left: 16, top: 16});
    assert.deepEqual(placeFloatingDock({
        viewport: {width: 1280, height: 720},
        panel: {width: 400, height: 48},
        offset: {x: 1000, y: 1000},
    }), {left: 864, top: 656});
    assert.deepEqual(placeFloatingDock({
        viewport: {width: 320, height: 100},
        panel: {width: 400, height: 48},
    }), {left: 16, top: 36});
});
