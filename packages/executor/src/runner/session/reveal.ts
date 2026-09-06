import type {Page} from 'playwright';
import {resolveExecutableLocator} from '@rpa/snapshot/locator';
import type {RunStepsDeps} from '../run_steps_types';
import {highlightElementFourCorners} from '../../runtime/trace/highlight/four_corner';
import {ensurePageSessionForPage} from './capture';
import {resolvePageSessionBusinessEntityRoot} from './entity_view';

export type PageSessionEntityRevealResult =
    | Readonly<{status: 'highlighted'}>
    | Readonly<{status: 'stale' | 'unresolved' | 'ambiguous'; message: string}>;

export type PageSessionEntityRevealInput = Readonly<{
    profileName: string;
    businessTag: string;
    scrollIntoView: boolean;
    highlightMs?: number;
}>;

const boundedHighlightMs = (value: number | undefined): number => {
    if (value === undefined) {return 900;}
    if (!Number.isFinite(value)) {return 900;}
    return Math.max(150, Math.min(3000, Math.round(value)));
};

export const revealPageSessionBusinessEntity = async (
    deps: RunStepsDeps,
    workspaceName: string,
    page: Page,
    input: PageSessionEntityRevealInput,
): Promise<PageSessionEntityRevealResult> => {
    const workspace = deps.workspace();
    if (workspace.name !== workspaceName) {
        throw new Error(`entity reveal workspace mismatch: bound=${workspace.name} requested=${workspaceName}`);
    }
    const entry = await ensurePageSessionForPage(deps, page, {
        // Reveal is presentation-only. Never force a capture for a stable page;
        // ensureFresh still refreshes when the real page session is stale.
        entityRules: {selection: 'explicit', profiles: [input.profileName]},
        entityRulesProvider: deps.entityRulesProvider?.() ?? undefined,
    });
    const root = resolvePageSessionBusinessEntityRoot(entry, input.businessTag);
    if (!root.ok) {
        if (root.error.code === 'ERR_AMBIGUOUS') {
            return {status: 'ambiguous', message: root.error.message};
        }
        if (root.error.code === 'ERR_NOT_FOUND') {
            return {status: 'stale', message: root.error.message};
        }
        return {status: 'unresolved', message: root.error.message};
    }
    const locatorId = entry.capture.control.locators.byNodeId[root.data.nodeId]?.[0];
    if (!locatorId) {
        return {status: 'unresolved', message: 'entity root has no resolvable page locator'};
    }
    const located = await resolveExecutableLocator(
        page,
        entry.capture.control.observation,
        entry.capture.control.locators,
        locatorId,
    );
    if (located.status !== 'resolved') {
        return {status: located.status, message: located.message};
    }
    if (input.scrollIntoView) {await located.locator.scrollIntoViewIfNeeded();}
    await highlightElementFourCorners(located.locator, boundedHighlightMs(input.highlightMs));
    return {status: 'highlighted'};
};
