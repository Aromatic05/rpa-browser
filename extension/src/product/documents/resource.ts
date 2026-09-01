/**
 * Resource document (AgentProductUI §9): Procedure / Recovery / Page Knowledge
 * / Demonstration / Automation opened as on-demand IDE documents instead of a
 * permanent Library page. Each document shows the real backend-projected
 * summary and exposes the existing authoring/execution capabilities as
 * resource actions (W8/W9) — Teach, Annotate, Replay, Run.
 */
import { uiText } from '../../shared/ui_locale.js';
import {
    button,
    card,
    cardTitle,
    el,
    hint,
    isMutationDisabled,
    muted,
    statusLine,
} from '../components/common.js';
import type { LibraryHealth, WorkspaceProductView } from '../model/contracts.js';
import type { ResourceKind } from '../model/documents.js';
import { isActiveActivity } from '../model/projection.js';
import type { DocumentContext } from './context.js';

const healthDetail = (health?: LibraryHealth): string => {
    if (health === 'ready') { return uiText('Dependencies are currently resolved.'); }
    if (health === 'needs_review') {
        return uiText('A dependency changed or needs review. Review the related knowledge before relying on this asset.');
    }
    if (health === 'broken') {
        return uiText('A required dependency is missing or invalid. Repair the related Page Knowledge or teach this flow again before running it.');
    }
    return uiText('Dependency health has not been verified yet.');
};

const healthStatus = (health?: LibraryHealth): HTMLElement => {
    if (health === 'ready') { return statusLine('✓', 'Ready', 'success'); }
    if (health === 'needs_review') { return statusLine('●', 'Needs review', 'warning'); }
    if (health === 'broken') { return statusLine('×', 'Broken reference', 'error'); }
    return statusLine('●', 'Health unknown', 'muted');
};

const KIND_LABELS: Record<ResourceKind, string> = {
    procedure: 'Procedure',
    recovery: 'Recovery',
    page_knowledge: 'Page Knowledge',
    demonstration: 'Demonstration',
    automation: 'Automation',
};

type ResourceInfo = {
    name: string;
    description?: string;
    meta: string;
    health?: LibraryHealth;
};

const findResource = (view: WorkspaceProductView, kind: ResourceKind, name: string): ResourceInfo | undefined => {
    const library = view.librarySummary;
    switch (kind) {
        case 'procedure': {
            const found = library.procedures.find((item) => item.name === name);
            return found
                ? { name: found.name, meta: uiText('Procedure · callable from automations'), health: found.health }
                : undefined;
        }
        case 'recovery': {
            const found = library.recoveries.find((item) => item.name === name);
            return found
                ? { name: found.name, meta: uiText('Recovery · used by the runner on failure'), health: found.health }
                : undefined;
        }
        case 'demonstration': {
            const found = library.demonstrations.find((item) => item.name === name);
            return found
                ? { name: found.name, meta: uiText(`${String(found.stepCount)} recorded actions`), health: found.health }
                : undefined;
        }
        case 'page_knowledge': {
            const found = library.pageKnowledge.find((item) => item.profileName === name);
            if (!found) { return undefined; }
            const parts = [
                found.pageKind ? uiText(found.pageKind) : undefined,
                found.entityCount === 1
                    ? uiText('1 entity')
                    : found.entityCount > 1
                      ? uiText(`${String(found.entityCount)} entities`)
                      : '',
            ].filter((part): part is string => part !== undefined && part.length > 0);
            return { name: found.label, description: found.urlPattern, meta: parts.join(' · '), health: found.health };
        }
        case 'automation': {
            const found = library.automations.find((item) => item.name === name);
            return found
                ? { name: found.name, description: found.description, meta: uiText('Automation'), health: found.health }
                : undefined;
        }
    }
};

const actionStatus = (ctx: DocumentContext, kind: 'automation' | 'demonstration', name: string): string | undefined => {
    const state = ctx.view.libraryAction;
    if (state?.kind !== kind || state.name !== name) { return undefined; }
    if (state.status === 'starting') { return uiText('Starting…'); }
    if (state.status === 'started') { return uiText(kind === 'automation' ? 'Automation started.' : 'Replay started.'); }
    return state.message ?? uiText('The action could not be started.');
};

export const renderResourceDocument = (
    root: HTMLElement,
    ctx: DocumentContext,
    kind: ResourceKind,
    name: string,
): void => {
    root.dataset.rpaProductDocument = 'resource';
    const info = findResource(ctx.view, kind, name);
    const busy = isActiveActivity(ctx.view);
    const disabled = isMutationDisabled(ctx) || busy;

    if (!info) {
        const missing = card([
            cardTitle(name),
            muted(uiText('This resource is not in the current workspace projection. It may have been removed.')),
        ]);
        missing.dataset.rpaProductBlock = 'resource-missing';
        root.append(missing);
        return;
    }

    const header = card([
        muted(uiText(KIND_LABELS[kind])),
        cardTitle(info.name),
        healthStatus(info.health),
        hint(healthDetail(info.health)),
    ]);
    header.dataset.rpaProductBlock = 'resource-header';
    root.append(header);

    const detail = el('div', 'rpa-resource-detail');
    detail.append(muted(info.meta));
    if (info.description && info.description !== info.name) {
        detail.append(muted(info.description));
    }
    root.append(detail);

    const actions = el('div', 'rpa-row');
    switch (kind) {
        case 'automation': {
            actions.append(
                button('Run', () => { ctx.actions.runAutomation(info.name); }, 'primary', {
                    disabled: disabled || info.health === 'broken',
                    dataAction: 'run-automation',
                }),
            );
            if (ctx.programDocuments.available) {
                actions.append(
                    button('Open in Script', () => { ctx.actions.openAutomation(info.name); }, 'ghost', {
                        dataAction: 'open-in-script',
                    }),
                );
            }
            const status = actionStatus(ctx, 'automation', info.name);
            if (status) {
                detail.append(muted(status));
            }
            break;
        }
        case 'procedure':
        case 'recovery': {
            actions.append(
                button('Teach again', () => { ctx.commands.openTeach(); }, 'ghost', {
                    disabled,
                    dataAction: 'teach',
                    ariaLabel: 'Teach again',
                }),
            );
            break;
        }
        case 'demonstration': {
            actions.append(
                button('Replay', () => { ctx.actions.replayDemonstration(info.name); }, 'primary', {
                    disabled: disabled || info.health === 'broken',
                    dataAction: 'replay-demonstration',
                }),
            );
            const status = actionStatus(ctx, 'demonstration', info.name);
            if (status) {
                detail.append(muted(status));
            }
            break;
        }
        case 'page_knowledge': {
            actions.append(
                button('Annotate/Edit', () => { ctx.commands.editPageKnowledge({ profileName: name }); }, 'primary', {
                    disabled,
                    dataAction: 'edit-page-knowledge',
                }),
            );
            break;
        }
    }
    root.append(actions);
    if (busy) {
        root.append(hint(uiText('The workspace is in use. Actions are paused.')));
    }
};
