import test from 'node:test';
import assert from 'node:assert/strict';
import {
    createWorkbenchKeybindingController,
    defaultKeybindings,
    findKeybindingConflict,
    keybindingFromKeyboardEvent,
    keyboardEventInitFromKeybinding,
    normalizeKeybindingOverrides,
    resolveKeybindings,
    isValidKeybinding,
} from '../keybindings.js';

const event = (input: Partial<KeyboardEvent> & Pick<KeyboardEvent, 'key'>): KeyboardEvent => ({
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...input,
} as KeyboardEvent);

test('keybinding codec canonicalizes Ctrl/Cmd into the portable Mod form', () => {
    assert.equal(keybindingFromKeyboardEvent(event({key: 'p', ctrlKey: true, shiftKey: true})), 'Mod+Shift+P');
    assert.equal(keybindingFromKeyboardEvent(event({key: 'p', metaKey: true})), 'Mod+P');
    assert.equal(keybindingFromKeyboardEvent(event({key: 'F11', shiftKey: true})), 'Shift+F11');
    assert.equal(keybindingFromKeyboardEvent(event({key: 'Shift', shiftKey: true})), null);
    assert.deepEqual(keyboardEventInitFromKeybinding('Mod+Shift+P'), {
        key: 'p', ctrlKey: true, altKey: false, shiftKey: true,
    });
});

test('keybinding overrides resolve over defaults without changing the command registry', () => {
    const defaults = defaultKeybindings();
    const resolved = resolveKeybindings({'debug.stepOver': 'F8'});
    assert.equal(defaults['debug.stepOver'], 'F10');
    assert.equal(resolved['debug.stepOver'], 'F8');
    assert.equal(resolved['debug.stepInto'], 'F11');
    assert.equal(defaults['workbench.previousDocument'], '', 'browser-reserved Mod+Tab is not a content Workbench default');
    assert.equal(defaults['workbench.closeDocument'], '', 'browser-reserved Mod+W is not a content Workbench default');
    assert.equal(defaults['workbench.openScript'], '', 'browser-reserved Mod+1 is not a content Workbench default');
    assert.equal(defaults['workbench.openChat'], '', 'browser-reserved Mod+2 is not a content Workbench default');
});

test('unmodified printable keys are never valid global Workbench bindings', () => {
    assert.equal(isValidKeybinding('Q'), false);
    assert.equal(isValidKeybinding('1'), false);
    assert.equal(isValidKeybinding('Mod+Q'), true);
    assert.equal(isValidKeybinding('F8'), true);
});

test('keybinding conflicts are reported against the effective command map', () => {
    const bindings = resolveKeybindings({'debug.stepOver': 'F8'});
    assert.equal(findKeybindingConflict(bindings, 'debug.stepOver', 'F11')?.id, 'debug.stepInto');
    assert.equal(findKeybindingConflict(bindings, 'debug.stepOver', 'F7'), null);
});

test('persisted keybinding overrides fail closed on invalid or conflicting values', () => {
    assert.deepEqual(normalizeKeybindingOverrides({
        'debug.stepOver': 'F11',
        'debug.stepInto': 'nope+F20',
        'workbench.quickOpen': 'Alt+Q',
        unknown: 'F8',
    }), {
        'workbench.quickOpen': 'Alt+Q',
    });
});

test('keybinding controller replays local changes over a delayed durable read', async () => {
    let resolveRead!: (value: Readonly<Record<string, string>>) => void;
    const read = new Promise<Readonly<Record<string, string>>>((resolve) => {resolveRead = resolve;});
    const writes: Array<Readonly<Record<string, string>>> = [];
    const controller = createWorkbenchKeybindingController({
        read: async () => await read,
        write: async (overrides) => {writes.push(overrides);},
    });

    const loading = controller.load();
    assert.deepEqual(controller.set('debug.stepOver', 'F8'), {ok: true});
    resolveRead({'workbench.quickOpen': 'Alt+Q'});
    const result = await loading;
    await new Promise<void>((resolve) => {setImmediate(resolve);});

    assert.equal(result.hydrated, true);
    assert.equal(controller.bindings()['debug.stepOver'], 'F8');
    assert.equal(controller.bindings()['workbench.quickOpen'], 'Alt+Q');
    assert.deepEqual(writes, [{'workbench.quickOpen': 'Alt+Q', 'debug.stepOver': 'F8'}]);
});

test('keybinding controller owns conflict checks and failed-read local recovery', async () => {
    const writes: Array<Readonly<Record<string, string>>> = [];
    const controller = createWorkbenchKeybindingController({
        read: async () => {throw new Error('storage unavailable');},
        write: async (overrides) => {writes.push(overrides);},
    });

    assert.deepEqual(controller.set('debug.stepOver', 'Mod+W'), {
        ok: false,
        error: 'Ctrl/Cmd + W is reserved by the browser.',
    });
    assert.deepEqual(controller.set('debug.stepOver', 'F11'), {
        ok: false,
        error: 'F11 is already assigned to Step Into.',
    });
    assert.deepEqual(controller.set('debug.stepOver', 'F8'), {ok: true});
    const result = await controller.load();
    await new Promise<void>((resolve) => {setImmediate(resolve);});

    assert.equal(result.hydrated, false);
    assert.equal(controller.bindings()['debug.stepOver'], 'F8');
    assert.deepEqual(writes, [{'debug.stepOver': 'F8'}]);
});
