import type {EntityKind, EntityRef, SemanticEntityInput} from './contracts';

const KIND_GENERIC_LABEL: Readonly<Record<EntityKind, string>> = {
    form: 'form',
    table: 'table',
    dialog: 'dialog',
    list: 'list',
    panel: 'panel',
    toolbar: 'toolbar',
    kv: 'key/value region',
    unknown: 'entity',
};

/** Selector-like chunks that would leak physical refs into the label. */
const SELECTOR_CHUNK = /(?:#[\w-]+|\.[\w-]+|\[[^\]]+\]|>>|\s*>)/g;
/** Explicit selector/reference prefixes from locator tooling. */
const REF_PREFIX = /(?:^|\s)(?:css|xpath|text|role|name|id|data-testid|testid|aria|nth|locator)=/gi;
/** Bare xpath path residue (e.g. `//div[2]`) left after the prefix is stripped. */
const XPATH_PATH = /(?:^|\s)\/\/[^\s]+/g;

/**
 * Strip selector/a11y/node-id residue from a runtime-provided label. Returns
 * `undefined` when nothing meaningful survives, so the caller falls back to a
 * kind-based generic label instead of projecting a raw token.
 */
export const sanitizeLabel = (label: string | undefined): string | undefined => {
    if (!label) {return undefined;}
    const clean = label.replace(SELECTOR_CHUNK, ' ').replace(REF_PREFIX, ' ').replace(XPATH_PATH, ' ').replace(/\s+/g, ' ').trim();
    return clean.length ? clean : undefined;
};

/** Stable FNV-1a hex hash used to derive an opaque entity id. */
export const hashOpaqueId = (input: string): string => {
    let hash = 0x811c9dc5;
    for (let index = 0; index < input.length; index += 1) {
        hash ^= input.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
};

/**
 * Build a sanitized opaque EntityRef from semantic Entity input. Selector residue is
 * scrubbed from the label; the entity id is opaque (runtime-supplied or a
 * stable hash); page-or-tab and reveal targets stay opaque.
 */
export const createEntityRef = (input: SemanticEntityInput): EntityRef => {
    const kind = input.kind ?? 'unknown';
    const label = sanitizeLabel(input.label) ?? KIND_GENERIC_LABEL[kind];
    const resolvable = input.resolvable ?? Boolean(input.revealTarget || input.pageOrTab);
    return {
        entityId: input.entityId ?? hashOpaqueId(`${label}|${input.pageOrTab ?? ''}|${input.revealTarget ?? ''}`),
        label,
        kind,
        ...(input.pageOrTab ? {pageOrTab: input.pageOrTab} : {}),
        ...(input.revealTarget ? {revealTarget: input.revealTarget} : {}),
        sensitivity: input.sensitivity ?? 'none',
        resolvable,
    };
};