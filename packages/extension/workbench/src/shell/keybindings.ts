import {t, type MessageKey} from '../i18n/index.js';
import {chromeLocalStorage} from './chromeStorage.js';
export type WorkbenchKeybindingCommandId =
    | 'workbench.quickOpen'
    | 'workbench.commandPalette'
    | 'workbench.previousDocument'
    | 'workbench.closeDocument'
    | 'workbench.openScript'
    | 'workbench.openChat'
    | 'editor.save'
    | 'editor.rename'
    | 'editor.toggleBreakpoint'
    | 'editor.goToDefinition'
    | 'editor.findReferences'
    | 'debug.runContinue'
    | 'debug.stop'
    | 'debug.stepOver'
    | 'debug.stepInto'
    | 'debug.stepOut';

export type WorkbenchKeybindingCategory = 'Workbench' | 'Editor' | 'Run / Debug';

export type WorkbenchKeybindingDefinition = Readonly<{
    id: WorkbenchKeybindingCommandId;
    label: string;
    labelKey: MessageKey;
    category: WorkbenchKeybindingCategory;
    categoryKey: MessageKey;
    defaultBinding: string;
}>;

export const WORKBENCH_KEYBINDING_DEFINITIONS: readonly WorkbenchKeybindingDefinition[] = Object.freeze([
    {id: 'workbench.quickOpen', label: 'Quick Open', labelKey: 'settings.keybindings.cmd.quickOpen', category: 'Workbench', categoryKey: 'settings.keybindings.category.workbench', defaultBinding: 'Mod+P'},
    {id: 'workbench.commandPalette', label: 'Command Palette', labelKey: 'settings.keybindings.cmd.commandPalette', category: 'Workbench', categoryKey: 'settings.keybindings.category.workbench', defaultBinding: 'Mod+Shift+P'},
    {id: 'workbench.previousDocument', label: 'Previous document', labelKey: 'settings.keybindings.cmd.previousDocument', category: 'Workbench', categoryKey: 'settings.keybindings.category.workbench', defaultBinding: ''},
    {id: 'workbench.closeDocument', label: 'Close document', labelKey: 'settings.keybindings.cmd.closeDocument', category: 'Workbench', categoryKey: 'settings.keybindings.category.workbench', defaultBinding: ''},
    {id: 'workbench.openScript', label: 'Open Script', labelKey: 'settings.keybindings.cmd.openScript', category: 'Workbench', categoryKey: 'settings.keybindings.category.workbench', defaultBinding: ''},
    {id: 'workbench.openChat', label: 'Open Chat', labelKey: 'settings.keybindings.cmd.openChat', category: 'Workbench', categoryKey: 'settings.keybindings.category.workbench', defaultBinding: ''},
    {id: 'editor.save', label: 'Save', labelKey: 'settings.keybindings.cmd.save', category: 'Editor', categoryKey: 'settings.keybindings.category.editor', defaultBinding: 'Mod+S'},
    {id: 'editor.rename', label: 'Rename symbol', labelKey: 'settings.keybindings.cmd.rename', category: 'Editor', categoryKey: 'settings.keybindings.category.editor', defaultBinding: 'F2'},
    {id: 'editor.toggleBreakpoint', label: 'Toggle breakpoint', labelKey: 'settings.keybindings.cmd.toggleBreakpoint', category: 'Editor', categoryKey: 'settings.keybindings.category.editor', defaultBinding: 'F9'},
    {id: 'editor.goToDefinition', label: 'Go to definition', labelKey: 'settings.keybindings.cmd.goToDefinition', category: 'Editor', categoryKey: 'settings.keybindings.category.editor', defaultBinding: 'F12'},
    {id: 'editor.findReferences', label: 'Find references', labelKey: 'settings.keybindings.cmd.findReferences', category: 'Editor', categoryKey: 'settings.keybindings.category.editor', defaultBinding: 'Shift+F12'},
    {id: 'debug.runContinue', label: 'Run / Continue', labelKey: 'settings.keybindings.cmd.runContinue', category: 'Run / Debug', categoryKey: 'settings.keybindings.category.runDebug', defaultBinding: 'F5'},
    {id: 'debug.stop', label: 'Stop', labelKey: 'settings.keybindings.cmd.stop', category: 'Run / Debug', categoryKey: 'settings.keybindings.category.runDebug', defaultBinding: 'Shift+F5'},
    {id: 'debug.stepOver', label: 'Step Over', labelKey: 'settings.keybindings.cmd.stepOver', category: 'Run / Debug', categoryKey: 'settings.keybindings.category.runDebug', defaultBinding: 'F10'},
    {id: 'debug.stepInto', label: 'Step Into', labelKey: 'settings.keybindings.cmd.stepInto', category: 'Run / Debug', categoryKey: 'settings.keybindings.category.runDebug', defaultBinding: 'F11'},
    {id: 'debug.stepOut', label: 'Step Out', labelKey: 'settings.keybindings.cmd.stepOut', category: 'Run / Debug', categoryKey: 'settings.keybindings.category.runDebug', defaultBinding: 'Shift+F11'},
]);

const DEFINITION_BY_ID = new Map(WORKBENCH_KEYBINDING_DEFINITIONS.map((definition) => [definition.id, definition]));
const COMMAND_IDS = new Set(WORKBENCH_KEYBINDING_DEFINITIONS.map((definition) => definition.id));

export type WorkbenchKeybindingOverrides = Readonly<Partial<Record<WorkbenchKeybindingCommandId, string>>>;
export type WorkbenchKeybindings = Readonly<Record<WorkbenchKeybindingCommandId, string>>;

export type WorkbenchKeybindingStore = Readonly<{
    read: () => Promise<WorkbenchKeybindingOverrides>;
    write: (overrides: WorkbenchKeybindingOverrides) => Promise<void>;
}>;

const STORAGE_KEY = 'rpaWorkbenchKeybindings:v1';
const MODIFIER_KEYS = new Set(['Control', 'Meta', 'Alt', 'Shift']);
const BROWSER_RESERVED_BINDINGS = new Set(['Mod+Tab', 'Mod+W', 'Mod+1', 'Mod+2']);

const normalizeBaseKey = (key: string): string | null => {
    if (MODIFIER_KEYS.has(key)) {return null;}
    if (/^F(?:[1-9]|1[0-2])$/iu.test(key)) {return key.toUpperCase();}
    if (key === ' ') {return 'Space';}
    if (key === 'Esc') {return 'Escape';}
    if (key.length === 1) {return key.toUpperCase();}
    const supported = new Set(['Tab', 'Enter', 'Escape', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);
    return supported.has(key) ? key : null;
};

export const keybindingFromKeyboardEvent = (event: KeyboardEvent): string | null => {
    const key = normalizeBaseKey(event.key);
    if (!key) {return null;}
    const parts: string[] = [];
    if (event.ctrlKey || event.metaKey) {parts.push('Mod');}
    if (event.altKey) {parts.push('Alt');}
    if (event.shiftKey) {parts.push('Shift');}
    parts.push(key);
    return parts.join('+');
};

export const isValidKeybinding = (binding: string): boolean => {
    const parts = binding.split('+');
    if (parts.length === 0) {return false;}
    const base = parts.at(-1);
    if (!base || normalizeBaseKey(base) !== base) {return false;}
    const modifiers = parts.slice(0, -1);
    if (new Set(modifiers).size !== modifiers.length) {return false;}
    if (!modifiers.every((part) => part === 'Mod' || part === 'Alt' || part === 'Shift')) {return false;}
    if (base.length === 1 && modifiers.length === 0) {return false;}
    return true;
};

export const isBrowserReservedKeybinding = (binding: string): boolean => BROWSER_RESERVED_BINDINGS.has(binding);

export const matchesKeybinding = (event: KeyboardEvent, binding: string): boolean =>
    keybindingFromKeyboardEvent(event) === binding;

export const keyboardEventInitFromKeybinding = (binding: string): KeyboardEventInit => {
    if (!isValidKeybinding(binding)) {throw new Error(`invalid keybinding: ${binding}`);}
    const parts = binding.split('+');
    const base = parts.at(-1) ?? '';
    return {
        key: base === 'Space' ? ' ' : base.length === 1 ? base.toLowerCase() : base,
        ctrlKey: parts.includes('Mod'),
        altKey: parts.includes('Alt'),
        shiftKey: parts.includes('Shift'),
    };
};

export const defaultKeybindings = (): WorkbenchKeybindings => Object.freeze(Object.fromEntries(
    WORKBENCH_KEYBINDING_DEFINITIONS.map((definition) => [definition.id, definition.defaultBinding]),
) as Record<WorkbenchKeybindingCommandId, string>);

export const normalizeKeybindingOverrides = (raw: unknown): WorkbenchKeybindingOverrides => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {return Object.freeze({});}
    const overrides: Partial<Record<WorkbenchKeybindingCommandId, string>> = {};
    const used = new Map(
        WORKBENCH_KEYBINDING_DEFINITIONS
            .filter((definition) => definition.defaultBinding.length > 0)
            .map((definition) => [definition.defaultBinding, definition.id]),
    );
    for (const definition of WORKBENCH_KEYBINDING_DEFINITIONS) {
        const value = (raw as Record<string, unknown>)[definition.id];
        if (
            typeof value !== 'string'
            || !isValidKeybinding(value)
            || isBrowserReservedKeybinding(value)
            || value === definition.defaultBinding
        ) {continue;}
        const owner = used.get(value);
        if (owner !== undefined && owner !== definition.id) {continue;}
        used.delete(definition.defaultBinding);
        overrides[definition.id] = value;
        used.set(value, definition.id);
    }
    return Object.freeze(overrides);
};

export const resolveKeybindings = (overrides: WorkbenchKeybindingOverrides): WorkbenchKeybindings => {
    const resolved = {...defaultKeybindings()};
    for (const definition of WORKBENCH_KEYBINDING_DEFINITIONS) {
        const binding = overrides[definition.id];
        if (binding && isValidKeybinding(binding)) {resolved[definition.id] = binding;}
    }
    return Object.freeze(resolved);
};

export const findKeybindingConflict = (
    bindings: WorkbenchKeybindings,
    commandId: WorkbenchKeybindingCommandId,
    binding: string,
): WorkbenchKeybindingDefinition | null =>
    WORKBENCH_KEYBINDING_DEFINITIONS.find((definition) => definition.id !== commandId && bindings[definition.id] === binding) ?? null;

export const formatKeybinding = (binding: string): string => binding.length === 0
    ? t('settings.keybindings.unassigned')
    : binding.replace('Mod', 'Ctrl/Cmd').replaceAll('+', ' + ');

export const keybindingDefinition = (id: WorkbenchKeybindingCommandId): WorkbenchKeybindingDefinition => {
    const definition = DEFINITION_BY_ID.get(id);
    if (!definition) {throw new Error(`unknown Workbench keybinding command: ${id}`);}
    return definition;
};

export const createChromeWorkbenchKeybindingStore = (): WorkbenchKeybindingStore => Object.freeze({
    read: async () => {
        const stored = await chromeLocalStorage().get([STORAGE_KEY]);
        return normalizeKeybindingOverrides(stored[STORAGE_KEY]);
    },
    write: async (overrides) => {
        const normalized = normalizeKeybindingOverrides(overrides);
        await chromeLocalStorage().set({[STORAGE_KEY]: normalized});
    },
});

export type WorkbenchKeybindingSetResult =
    | Readonly<{ok: true}>
    | Readonly<{ok: false; error: string}>;

export type WorkbenchKeybindingController = Readonly<{
    overrides(): WorkbenchKeybindingOverrides;
    bindings(): WorkbenchKeybindings;
    isLoaded(): boolean;
    set(commandId: WorkbenchKeybindingCommandId, binding: string): WorkbenchKeybindingSetResult;
    reset(commandId: WorkbenchKeybindingCommandId): void;
    load(): Promise<Readonly<{overrides: WorkbenchKeybindingOverrides; hydrated: boolean}>>;
}>;

/** Owns durable override hydration plus the effective conflict-checked map. */
export const createWorkbenchKeybindingController = (
    store?: WorkbenchKeybindingStore,
): WorkbenchKeybindingController => {
    type Mutation = (current: WorkbenchKeybindingOverrides) => WorkbenchKeybindingOverrides;
    let overrides: WorkbenchKeybindingOverrides = Object.freeze({});
    let loaded = store === undefined;
    let pending: Mutation[] = [];
    let loading: Promise<Readonly<{overrides: WorkbenchKeybindingOverrides; hydrated: boolean}>> | null = null;

    const persist = (): void => {
        if (!store || !loaded) {return;}
        void store.write(overrides).catch(() => undefined);
    };
    const mutate = (mutation: Mutation): void => {
        overrides = mutation(overrides);
        if (!loaded) {pending.push(mutation);}
        else {persist();}
    };
    const set = (
        commandId: WorkbenchKeybindingCommandId,
        binding: string,
    ): WorkbenchKeybindingSetResult => {
        if (isBrowserReservedKeybinding(binding)) {
            return {ok: false, error: t('settings.keybindings.error.reserved', {binding: formatKeybinding(binding)})};
        }
        const conflict = findKeybindingConflict(resolveKeybindings(overrides), commandId, binding);
        if (conflict) {
            return {
                ok: false,
                error: t('settings.keybindings.error.conflict', {
                    binding: formatKeybinding(binding),
                    label: t(conflict.labelKey),
                }),
            };
        }
        const definition = keybindingDefinition(commandId);
        mutate((current) => {
            const next = {...current};
            if (binding === definition.defaultBinding) {Reflect.deleteProperty(next, commandId);}
            else {next[commandId] = binding;}
            return Object.freeze(next);
        });
        return {ok: true};
    };
    const reset = (commandId: WorkbenchKeybindingCommandId): void => {
        mutate((current) => {
            const next = {...current};
            Reflect.deleteProperty(next, commandId);
            return Object.freeze(next);
        });
    };
    const load = (): Promise<Readonly<{overrides: WorkbenchKeybindingOverrides; hydrated: boolean}>> => {
        if (!store) {return Promise.resolve({overrides, hydrated: false});}
        if (loaded) {return Promise.resolve({overrides, hydrated: true});}
        loading ??= (async () => {
            try {
                let next = await store.read();
                const queued = pending;
                pending = [];
                for (const mutation of queued) {next = mutation(next);}
                overrides = next;
                loaded = true;
                if (queued.length > 0) {persist();}
                return {overrides, hydrated: true};
            } catch {
                pending = [];
                loaded = true;
                persist();
                return {overrides, hydrated: false};
            }
        })().finally(() => {loading = null;});
        return loading;
    };

    return Object.freeze({
        overrides: () => overrides,
        bindings: () => resolveKeybindings(overrides),
        isLoaded: () => loaded,
        set,
        reset,
        load,
    });
};

export const isWorkbenchKeybindingCommandId = (value: string): value is WorkbenchKeybindingCommandId => COMMAND_IDS.has(value as WorkbenchKeybindingCommandId);
