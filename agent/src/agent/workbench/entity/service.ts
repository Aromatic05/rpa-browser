import crypto from 'node:crypto';
import type {Page} from 'playwright';
import type {RunStepsDeps} from '../../../automation/runner/run_steps_types';
import {buildPageSessionEntityView, ensurePageSessionForPage} from '../../../automation/runner/session';
import {resolveExecutableLocator} from '../../../automation/snapshot/indexes/locator/execute';
import {highlightElementFourCorners} from '../../../automation/runner/trace/highlight/four_corner';
import type {WorkspaceTabs} from '../../../automation/runtime/workspace/tabs';
import type {EntityKind, EntityRef} from '../presentation/contracts';

export type EntityRevealMode = 'hover' | 'reveal';

export type RegisterEntityInput = Readonly<{
    label: string;
    profileName: string;
    entityKey: string;
    businessTag: string;
    tabName?: string;
}>;

export type EntityRevealResult =
    | Readonly<{status: 'highlighted'; entity: EntityRef}>
    | Readonly<{status: 'stale' | 'unresolved' | 'ambiguous'; entity: EntityRef; message: string}>;

export type WorkbenchEntityService = Readonly<{
    register: (input: RegisterEntityInput) => EntityRef;
    get: (revealTarget: string) => EntityRef | null;
    reveal: (revealTarget: string, mode: EntityRevealMode, highlightMs?: number) => Promise<EntityRevealResult>;
    forget: (revealTarget: string) => boolean;
}>;

type StoredEntity = Readonly<{
    ref: EntityRef;
    input: RegisterEntityInput;
}>;

export type WorkbenchEntityServiceOptions = Readonly<{
    workspaceName: string;
    tabs: WorkspaceTabs;
    runStepsDeps: RunStepsDeps;
    now?: () => number;
}>;

const boundedHighlightMs = (value: number | undefined): number => {
    if (value === undefined) {return 900;}
    if (!Number.isFinite(value)) {return 900;}
    return Math.max(150, Math.min(3000, Math.round(value)));
};

const publicRef = (stored: StoredEntity, resolvable: boolean): EntityRef => ({
    ...stored.ref,
    resolvable,
});

const entityKindFromRules = (
    input: RegisterEntityInput,
    options: WorkbenchEntityServiceOptions,
): EntityKind => {
    const provider = options.runStepsDeps.resolveEntityRulesProvider?.(options.workspaceName);
    const index = provider?.resolveExports(input.profileName).index;
    const entity = index?.entities.find((candidate) =>
        candidate.entityKey === input.entityKey && candidate.businessTag === input.businessTag);
    return entity?.kind ?? 'unknown';
};

const activeTabName = (tabs: WorkspaceTabs): string | null => tabs.getActiveTab()?.name ?? null;

export const selectEntityRootLocatorId = (
    entities: readonly Readonly<{businessTag?: string; nodeId: string}>[],
    byNodeId: Readonly<Record<string, readonly string[]>>,
    businessTag: string,
):
    | Readonly<{status: 'resolved'; locatorId: string}>
    | Readonly<{status: 'missing'}>
    | Readonly<{status: 'ambiguous'}>
    | Readonly<{status: 'unresolved'}> => {
    const roots = entities.filter((entity) => entity.businessTag === businessTag);
    if (roots.length === 0) {return {status: 'missing'};}
    if (roots.length > 1) {return {status: 'ambiguous'};}
    const locatorId = byNodeId[roots[0].nodeId][0];
    return locatorId ? {status: 'resolved', locatorId} : {status: 'unresolved'};
};

const resolvePage = async (
    stored: StoredEntity,
    mode: EntityRevealMode,
    options: WorkbenchEntityServiceOptions,
): Promise<{page: Page; tabName: string} | null> => {
    const requested = stored.input.tabName ?? activeTabName(options.tabs);
    if (!requested || !options.tabs.hasTab(requested)) {return null;}
    if (mode === 'hover' && activeTabName(options.tabs) !== requested) {return null;}
    if (mode === 'reveal') {options.tabs.setActiveTab(requested);}
    const page = await options.tabs.awaitTabPage(requested, options.runStepsDeps.config.waitPolicy.pageReadyTimeoutMs || 1500);
    if (page.isClosed()) {return null;}
    return {page, tabName: requested};
};

export const createWorkbenchEntityService = (
    options: WorkbenchEntityServiceOptions,
): WorkbenchEntityService => {
    const entities = new Map<string, StoredEntity>();

    const register = (input: RegisterEntityInput): EntityRef => {
        const revealTarget = crypto.randomUUID();
        const entityId = crypto.randomUUID();
        const ref: EntityRef = Object.freeze({
            entityId,
            label: input.label,
            kind: entityKindFromRules(input, options),
            ...(input.tabName ? {pageOrTab: input.tabName} : {}),
            revealTarget,
            sensitivity: 'none',
            resolvable: true,
        });
        entities.set(revealTarget, Object.freeze({ref, input: structuredClone(input)}));
        return ref;
    };

    const getStored = (revealTarget: string): StoredEntity | null => entities.get(revealTarget) ?? null;

    const reveal = async (
        revealTarget: string,
        mode: EntityRevealMode,
        highlightMs?: number,
    ): Promise<EntityRevealResult> => {
        const stored = getStored(revealTarget);
        if (!stored) {
            const stale: EntityRef = {
                entityId: revealTarget,
                label: 'entity',
                kind: 'unknown',
                revealTarget,
                sensitivity: 'none',
                resolvable: false,
            };
            return {status: 'stale', entity: stale, message: 'entity reference is no longer available'};
        }
        const pageTarget = await resolvePage(stored, mode, options);
        if (!pageTarget) {
            return {status: 'stale', entity: publicRef(stored, false), message: 'entity page is not currently available'};
        }
        const entry = await ensurePageSessionForPage(options.runStepsDeps, options.workspaceName, pageTarget.page, {
            // Reveal is presentation-only. Never force a new capture merely
            // because the user hovered/clicked an Entity chip: that would
            // advance the World revision and invalidate a paused transaction.
            // ensureFresh still refreshes when the actual page session is
            // stale, but a stable page keeps the exact pinned revision.
            entityRules: {selection: 'explicit', profiles: [stored.input.profileName]},
            entityRulesProvider: options.runStepsDeps.resolveEntityRulesProvider?.(options.workspaceName) ?? undefined,
        });
        const rootLocator = selectEntityRootLocatorId(
            buildPageSessionEntityView(entry).entities,
            entry.capture.control.locators.byNodeId,
            stored.input.businessTag,
        );
        if (rootLocator.status === 'missing') {
            return {status: 'stale', entity: publicRef(stored, false), message: 'entity root is not present in the current page'};
        }
        if (rootLocator.status === 'ambiguous') {
            return {status: 'ambiguous', entity: publicRef(stored, false), message: 'entity root matched multiple page entities'};
        }
        if (rootLocator.status === 'unresolved') {
            return {status: 'unresolved', entity: publicRef(stored, false), message: 'entity root has no resolvable page locator'};
        }
        const located = await resolveExecutableLocator(
            pageTarget.page,
            entry.capture.control.observation,
            entry.capture.control.locators,
            rootLocator.locatorId,
        );
        if (located.status !== 'resolved') {
            const status = located.status === 'ambiguous' ? 'ambiguous' : located.status === 'stale' ? 'stale' : 'unresolved';
            return {status, entity: publicRef(stored, false), message: located.message};
        }
        if (mode === 'reveal') {await located.locator.scrollIntoViewIfNeeded();}
        await highlightElementFourCorners(located.locator, boundedHighlightMs(highlightMs));
        return {status: 'highlighted', entity: publicRef(stored, true)};
    };

    return {
        register,
        get: (revealTarget) => {
            const stored = getStored(revealTarget);
            return stored ? publicRef(stored, true) : null;
        },
        reveal,
        forget: (revealTarget) => entities.delete(revealTarget),
    };
};
