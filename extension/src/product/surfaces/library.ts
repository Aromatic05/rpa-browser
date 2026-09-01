/**
 * Workspace Library surface (spec §9.3). Dependency-oriented and user-facing:
 * Automations, Procedures & Recovery, Demonstrations, and Page Knowledge.
 * Never renders raw DSL/YAML/step JSON; never presents Step as an asset.
 */
import { isActiveActivity } from '../model/projection.js';
import {uiText} from '../../shared/ui_locale.js';
import {
    button,
    card,
    el,
    emptyState,
    hint,
    isMutationDisabled,
    type SurfaceContext,
} from '../components/common.js';

const section = (key: string, title: string): HTMLElement => {
    const wrap = el('div', 'rpa-library-section');
    wrap.dataset.rpaProductLib = key;
    wrap.append(el('div', 'rpa-library-heading', [uiText(title)]));
    return wrap;
};

const libraryItem = (name: string, meta: string, actions?: HTMLElement | null, detail?: string): HTMLElement => {
    const item = el('div', 'rpa-library-item');
    const main = el('div', 'rpa-library-main');
    main.append(
        el('div', 'rpa-library-name', [name]),
        el('div', 'rpa-library-meta', [meta]),
    );
    if (detail) {
        main.append(hint(detail));
    }
    item.append(main);
    if (actions) {
        item.append(actions);
    }
    return item;
};

const healthMarker = (health?: string): string => {
    if (health === 'needs_review') {return uiText(' · needs review');}
    if (health === 'broken') {return uiText(' · broken reference');}
    if (health === 'unknown') {return uiText(' · health unknown');}
    return '';
};

const healthDetail = (health?: string): string => {
    if (health === 'ready') {return uiText('Dependencies are currently resolved.');}
    if (health === 'needs_review') {
        return uiText('A dependency changed or needs review. Review the related knowledge before relying on this asset.');
    }
    if (health === 'broken') {
        return uiText('A required dependency is missing or invalid. Repair the related Page Knowledge or teach this flow again before running it.');
    }
    return uiText('Dependency health has not been verified yet.');
};

const assetKey = (kind: string, name: string): string => `${kind}:${name}`;

const detailButton = (ctx: SurfaceContext, key: string): HTMLButtonElement =>
    button(ctx.ui.selectedLibraryAsset === key ? 'Hide details' : 'Details', () => {
        ctx.ui.selectedLibraryAsset = ctx.ui.selectedLibraryAsset === key ? null : key;
        ctx.rerender();
    }, 'ghost', {dataAction: 'library-details'});

const actionRow = (...actions: HTMLButtonElement[]): HTMLElement => el('div', 'rpa-row', actions);

const actionStatus = (ctx: SurfaceContext, kind: 'automation' | 'demonstration', name: string): string | undefined => {
    const state = ctx.view.libraryAction;
    if (state?.kind !== kind || state.name !== name) {return undefined;}
    if (state.status === 'starting') {return uiText('Starting…');}
    if (state.status === 'started') {return uiText(kind === 'automation' ? 'Automation started.' : 'Replay started.');}
    return state.message ?? uiText('The action could not be started.');
};

export const renderLibrarySurface = (root: HTMLElement, ctx: SurfaceContext): void => {
    const library = ctx.view.librarySummary;
    const mutationsDisabled = isMutationDisabled(ctx);
    const workspaceBusy = isActiveActivity(ctx.view);
    if (ctx.view.libraryUnavailable) {
        root.append(
            card([hint(uiText('This workspace service does not expose a Library projection yet; the lists below may be incomplete.'))]),
        );
    }

    const automations = section('automations', 'Automations');
    if (library.automations.length === 0) {
        automations.append(emptyState('No automations yet.'));
    }
    for (const automation of library.automations) {
        const key = assetKey('automation', automation.name);
        const runDisabled = mutationsDisabled || workspaceBusy || automation.health === 'broken';
        const status = actionStatus(ctx, 'automation', automation.name);
        const description = automation.description?.trim();
        const summary = description && description !== automation.name
            ? description
            : uiText('Saved automation');
        const detail = ctx.ui.selectedLibraryAsset === key
            ? [healthDetail(automation.health), status].filter((part): part is string => part !== undefined).join(' ')
            : status;
        automations.append(
            libraryItem(
                automation.name,
                `${summary}${healthMarker(automation.health)}`,
                actionRow(
                    button('Run', () => {ctx.commands.runAutomation(automation.name);}, 'primary', {
                        disabled: runDisabled,
                        dataAction: 'run-automation',
                    }),
                    detailButton(ctx, key),
                ),
                detail,
            ),
        );
    }
    root.append(automations);

    const proceduresAndRecovery = section('procedures', 'Procedures & Recovery');
    const procedureItems = library.procedures.map((procedure) => {
        const key = assetKey('procedure', procedure.name);
        return libraryItem(
            procedure.name,
            uiText(`Procedure · callable from workflows${healthMarker(procedure.health)}`),
            actionRow(detailButton(ctx, key)),
            ctx.ui.selectedLibraryAsset === key ? healthDetail(procedure.health) : undefined,
        );
    });
    const recoveryItems = library.recoveries.map((recovery) => {
        const key = assetKey('recovery', recovery.name);
        return libraryItem(
            recovery.name,
            uiText(`Recovery · used by the runner on failure${healthMarker(recovery.health)}`),
            actionRow(detailButton(ctx, key)),
            ctx.ui.selectedLibraryAsset === key ? healthDetail(recovery.health) : undefined,
        );
    });
    if (procedureItems.length === 0 && recoveryItems.length === 0) {
        proceduresAndRecovery.append(emptyState('No procedures or recoveries yet.'));
    }
    for (const item of procedureItems) {
        proceduresAndRecovery.append(item);
    }
    for (const item of recoveryItems) {
        proceduresAndRecovery.append(item);
    }
    root.append(proceduresAndRecovery);

    const demonstrations = section('demonstrations', 'Demonstrations');
    if (library.demonstrations.length === 0) {
        demonstrations.append(emptyState('No demonstrations yet.'));
    }
    for (const demonstration of library.demonstrations) {
        const key = assetKey('demonstration', demonstration.name);
        const replayDisabled = mutationsDisabled || workspaceBusy || demonstration.health === 'broken';
        const status = actionStatus(ctx, 'demonstration', demonstration.name);
        const detail = ctx.ui.selectedLibraryAsset === key
            ? [healthDetail(demonstration.health), status].filter((part): part is string => part !== undefined).join(' ')
            : status;
        demonstrations.append(
            libraryItem(
                demonstration.name,
                uiText(`${String(demonstration.stepCount)} recorded actions${healthMarker(demonstration.health)}`),
                actionRow(
                    button('Replay', () => {ctx.commands.replayDemonstration(demonstration.name);}, 'primary', {
                        disabled: replayDisabled,
                        dataAction: 'replay-demonstration',
                    }),
                    detailButton(ctx, key),
                ),
                detail,
            ),
        );
    }
    root.append(demonstrations);

    const pageKnowledge = section('pageKnowledge', 'Page Knowledge');
    if (library.pageKnowledge.length === 0) {
        pageKnowledge.append(emptyState('No Page Knowledge yet.'));
    }
    for (const knowledge of library.pageKnowledge) {
        const key = assetKey('page-knowledge', knowledge.profileName);
        const parts = [
        knowledge.pageKind ? uiText(knowledge.pageKind) : undefined,
        knowledge.entityCount === 1
            ? uiText('1 entity')
            : knowledge.entityCount > 1
              ? uiText(`${String(knowledge.entityCount)} entities`)
              : '',
        ].filter((part): part is string => part !== undefined && part.length > 0);
        const marker = healthMarker(knowledge.health);
        pageKnowledge.append(
            libraryItem(
                knowledge.label,
                `${parts.join(' · ')}${marker}`,
                actionRow(
                    button(
                        'Annotate/Edit',
                        () => {
                            ctx.commands.editPageKnowledge({ profileName: knowledge.profileName });
                        },
                        'ghost',
                        { disabled: mutationsDisabled || workspaceBusy, dataAction: 'edit-page-knowledge' },
                    ),
                    detailButton(ctx, key),
                ),
                ctx.ui.selectedLibraryAsset === key ? healthDetail(knowledge.health) : undefined,
            ),
        );
    }
    root.append(pageKnowledge);

    if (workspaceBusy) {
        root.append(card([hint(uiText('The workspace is in use. Editing is paused.'))]));
    }
};