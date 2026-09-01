/**
 * Home / Composer surface plus the first-class Teach and Annotate authoring
 * entry points (spec §5). The Teach surface renders the structured
 * procedure/recovery setup and the secondary Basic Demonstration path; the
 * Annotate surface is a thin bridge to the existing annotator canvas.
 */
import type { TeachKind } from '../model/contracts.js';
import { isActiveActivity } from '../model/projection.js';
import {uiText} from '../../shared/ui_locale.js';
import {
    button,
    card,
    cardTitle,
    el,
    elAttrs,
    fieldLabel,
    hint,
    isMutationDisabled,
    muted,
    sectionTitle,
    statusLine,
    stopButton,
    type SurfaceContext,
} from '../components/common.js';

const SUGGESTIONS = ['Order form', 'Sync contacts', 'Summarize this page'];
const isValidArtifactName = (value: string): boolean => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value.trim());

const TEACH_KIND_OPTIONS: Array<{ value: TeachKind; label: string; hint: string; structured: boolean }> = [
    {
        value: 'procedure',
        label: 'Reusable business procedure',
        hint: 'Saves a structured Procedure the agent can call from workflows.',
        structured: true,
    },
    {
        value: 'recovery',
        label: 'Error recovery',
        hint: 'Saves a structured Recovery the agent uses when a step fails.',
        structured: true,
    },
    {
        value: 'demonstration',
        label: 'Basic demonstration',
        hint: 'Secondary: records a raw example for replay.',
        structured: false,
    },
];

const activeActivitySummary = (ctx: SurfaceContext): { title: string; statusText: string } => {
    if (ctx.view.activeTask) {
        const waiting = ctx.view.activeTask.status === 'waiting_for_user';
        const paused = ctx.view.activeTask.status === 'paused';
        return {
            title: ctx.view.activeTask.title,
            statusText: waiting ? 'Waiting for you' : paused ? 'Paused' : 'Running',
        };
    }
    if (ctx.view.reservation === 'teach' || ctx.view.authoring?.teach) {
        return {
            title: ctx.view.authoring?.teach?.interrupted ? 'Teaching interrupted' : 'Teaching in progress',
            statusText: ctx.view.authoring?.teach?.interrupted ? 'Needs your review' : 'Running',
        };
    }
    if (ctx.view.reservation === 'annotate' || ctx.view.authoring?.annotate?.active) {
        return { title: 'Annotating in progress', statusText: 'Running' };
    }
    return { title: 'Playback in progress', statusText: 'Running' };
};

/** Spec §5.2: never queue; open the current activity or stop it. */
const renderActivityGuard = (root: HTMLElement, ctx: SurfaceContext): void => {
    const summary = activeActivitySummary(ctx);
    const guard = card([
        cardTitle(uiText('This workspace is already in use.')),
        muted(uiText(summary.title)),
        statusLine('●', summary.statusText, 'running', true),
    ]);
    guard.dataset.rpaProductGuard = 'true';
    const row = el('div', 'rpa-row');
    row.append(
        button(
            'Open current activity',
            () => {
                ctx.commands.openCurrentActivity();
            },
            'primary',
            { dataAction: 'open-current' },
        ),
    );
    if (ctx.view.activeTask) {
        row.append(stopButton(ctx));
    }
    guard.append(row);
    root.append(guard);
};

const renderErrorStrip = (root: HTMLElement, ctx: SurfaceContext): void => {
    const startError = ctx.view.startError;
    if (!startError) {
        return;
    }
    const copy =
        startError.kind === 'service'
            ? 'Agent service is not reachable.'
            : startError.kind === 'auth'
              ? 'Could not authenticate the agent session. See Developer mode for details.'
              : 'No active workspace for this tab.';
    const strip = elAttrs('div', 'rpa-error-strip', { 'data-rpa-product-error': startError.kind }, [uiText(copy)]);
    root.append(strip);
};

const renderComposer = (root: HTMLElement, ctx: SurfaceContext): void => {
    root.append(sectionTitle('New task'));

    const prompt = ctx.ui.composer.trim();
    const modelReady = ctx.view.modelConfigured !== false;
    const startDisabled = prompt.length === 0 || !modelReady || isMutationDisabled(ctx) || ctx.view.startError !== undefined;

    const textarea = document.createElement('textarea');
    textarea.className = 'rpa-textarea';
    textarea.placeholder = uiText('Describe what the agent should do…');
    textarea.dataset.rpaProductComposer = 'true';
    textarea.value = ctx.ui.composer;

    const startRow = el('div', 'rpa-row');
    const startButton = button(
        'Start Task',
        () => {
            const value = ctx.ui.composer.trim();
            if (value.length > 0) {
                ctx.commands.startTask(value);
            }
        },
        'primary',
        { disabled: startDisabled, dataAction: 'start', ariaLabel: 'Start task' },
    );
    if (!modelReady) {
        startRow.append(
            button('Model settings', () => {ctx.commands.openModelSettings();}, 'primary', {
                dataAction: 'model-settings',
            }),
        );
    }
    startRow.append(startButton);

    const canStart = (): boolean =>
        ctx.ui.composer.trim().length > 0
        && modelReady
        && !isMutationDisabled(ctx)
        && ctx.view.startError === undefined;

    textarea.addEventListener('input', () => {
        ctx.ui.composer = textarea.value;
        startButton.disabled = !canStart();
    });
    textarea.addEventListener('keydown', (event: KeyboardEvent) => {
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            const value = ctx.ui.composer.trim();
            if (value.length > 0 && canStart()) {
                ctx.commands.startTask(value);
            }
        }
    });

    const example = hint(uiText('e.g. "Fill the order form on this page and submit the delivery address I entered."'));

    const chips = el('div', 'rpa-row');
    for (const suggestion of SUGGESTIONS) {
        chips.append(
            button(
                suggestion,
                () => {
                    ctx.ui.composer = uiText(suggestion);
                    ctx.rerender();
                },
                'ghost',
                { dataAction: `suggest-${suggestion}` },
            ),
        );
    }

    const helper = !modelReady
        ? muted(uiText('Write the task now if you want. Connect a model once, then Start Task becomes available.'))
        : prompt.length === 0
            ? muted(uiText('Describe the task first.'))
            : null;

    const composerChildren: Array<Node | string> = [textarea, example, chips];
    if (helper) {
        composerChildren.push(helper);
    }
    composerChildren.push(startRow);
    const composerCard = card(composerChildren);
    composerCard.dataset.rpaProductSurfaceBlock = 'composer';
    root.append(composerCard);
    renderErrorStrip(root, ctx);

    root.append(el('div', 'rpa-block', [sectionTitle('Help the agent learn this workspace')]));
    const learnCard = card([
        button(
            'Teach a workflow',
            () => {
                ctx.commands.openTeach();
            },
            'ghost',
            { dataAction: 'teach', ariaLabel: 'Teach a workflow' },
        ),
        button(
            'Annotate this page',
            () => {
                ctx.commands.openAnnotate();
            },
            'ghost',
            { dataAction: 'annotate', ariaLabel: 'Annotate this page' },
        ),
        muted(uiText('Teach structured procedures or record a demonstration; annotate business objects for Page Knowledge.')),
    ]);
    learnCard.dataset.rpaProductSurfaceBlock = 'learn';
    root.append(learnCard);
};

export const renderHomeSurface = (root: HTMLElement, ctx: SurfaceContext): void => {
    if (isActiveActivity(ctx.view)) {
        renderActivityGuard(root, ctx);
        return;
    }
    renderComposer(root, ctx);
};

const renderTeachStatus = (root: HTMLElement, ctx: SurfaceContext): void => {
    const teach = ctx.view.authoring?.teach;
    if (!teach) {
        return;
    }
    if (teach.phase === 'recording') {
        const copy = teach.interrupted
            ? 'Teaching interrupted — recording did not resume on this page'
            : `Teaching · ${String(teach.stepCount)} actions`;
        const pill = statusLine('●', copy, teach.interrupted ? 'waiting' : 'running', !teach.interrupted);
        const activityCopy = teach.interrupted
            ? hint(uiText('The workspace is still reserved for this teaching activity. Discard it, or restart teaching from a new session.'))
            : muted(uiText('The on-page recorder owns this teaching activity. Finish the workflow there, then stop to review it here.'));
        const row = el('div', 'rpa-row');
        row.append(
            button(
                'Stop & Review',
                () => {
                    ctx.commands.stopTeach();
                },
                'primary',
                { dataAction: 'stop-teach' },
            ),
        );
        if (teach.interrupted) {
            row.append(
                button('Discard', () => { ctx.commands.discardTeach(); }, 'danger', { dataAction: 'discard-teach' }),
            );
        }
        root.append(card([pill, activityCopy, row]));
        return;
    }
    if (teach.phase === 'review') {
        const review = teach.review;
        const saveLabel = teach.teachKind === 'procedure' ? 'Save Procedure' : teach.teachKind === 'recovery' ? 'Save Recovery' : 'Save Demonstration';
        const summary = review
            ? [hint(review.summary), ...review.stepSummaries.map((line) => muted(line))]
            : [hint(uiText('Review the recorded teaching before saving.'))];
        if (teach.teachKind === 'demonstration') {
            const name = document.createElement('input');
            name.type = 'text';
            name.className = 'rpa-input';
            name.maxLength = 80;
            name.placeholder = uiText('Demonstration name');
            name.value = ctx.ui.demonstrationName;
            name.dataset.rpaProductField = 'demonstration-name';
            name.addEventListener('input', () => {
                ctx.ui.demonstrationName = name.value;
                ctx.rerender();
            });
            summary.push(name);
            if (!isValidArtifactName(ctx.ui.demonstrationName)) {
                summary.push(hint(uiText('Use letters, numbers, dots, underscores, or hyphens; spaces are not allowed.')));
            }
        }
        const row = el('div', 'rpa-row');
        const demonstrationNameInvalid = teach.teachKind === 'demonstration'
            && !isValidArtifactName(ctx.ui.demonstrationName);
        row.append(
            button(saveLabel, () => { ctx.commands.saveTeach(ctx.ui.demonstrationName); }, 'primary', {
                disabled: isMutationDisabled(ctx) || (review ? !review.canSave : false) || demonstrationNameInvalid,
                dataAction: 'save-teach',
            }),
            button('Discard', () => { ctx.commands.discardTeach(); }, 'danger', { dataAction: 'discard-teach' }),
        );
        root.append(card([statusLine('✓', 'Ready to save', 'success'), ...summary, row]));
        return;
    }
    if (teach.phase === 'saving') {
        root.append(card([muted(uiText('Saving…'))]));
    }
    if (teach.phase === 'setup' && ctx.view.reservation === 'teach') {
        const row = el('div', 'rpa-row');
        row.append(
            button('End Teaching', () => { ctx.commands.discardTeach(); }, 'ghost', { dataAction: 'end-teach' }),
        );
        root.append(card([
            statusLine('…', 'Preparing teaching activity', 'info', true),
            muted(uiText('The workspace is reserved while the on-page recorder starts.')),
            row,
        ]));
    }
};

export const renderTeachSurface = (root: HTMLElement, ctx: SurfaceContext): void => {
    if (ctx.view.reservation === 'teach') {
        const teach = ctx.view.authoring?.teach;
        if (teach) {
            renderTeachStatus(root, ctx);
        } else {
            root.append(card([
                statusLine('…', 'Restoring teaching activity', 'info', true),
                muted(uiText('This workspace is reserved for teaching. The activity state is being restored.')),
                button('End Teaching', () => {ctx.commands.discardTeach();}, 'ghost', {dataAction: 'end-teach'}),
            ]));
        }
        return;
    }

    const isStructured = ctx.ui.teachKind === 'procedure' || ctx.ui.teachKind === 'recovery';

    const kindField = el('div', 'rpa-block');
    kindField.append(fieldLabel(uiText('What are you teaching?')));
    for (const option of TEACH_KIND_OPTIONS) {
        const row = el('label', 'rpa-teach-option');
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'rpa-teach-kind';
        radio.value = option.value;
        radio.checked = ctx.ui.teachKind === option.value;
        radio.dataset.rpaProductField = 'teach-kind';
        radio.addEventListener('change', () => {
            if (radio.checked) {
                ctx.ui.teachKind = option.value;
                if (option.value === 'demonstration') {ctx.ui.demonstrationName = '';}
                ctx.rerender();
            }
        });
        row.append(radio, el('span', undefined, [uiText(option.label)]), hint(uiText(option.hint)));
        kindField.append(row);
    }
    root.append(card([kindField]));

    root.append(
        hint(
            uiText(isStructured
                ? 'Structured teaching saves a reusable Procedure or Recovery the agent can call on.'
                : 'Basic demonstration is the secondary path: a raw recorded example for replay.'),
        ),
    );

    let selectedArea = '';
    if (isStructured) {
        const areas = ctx.view.authoring?.teach?.businessAreas ?? [];
        const areaField = el('div', 'rpa-block');
        areaField.append(fieldLabel(uiText('Business area')));
        const select = document.createElement('select');
        select.className = 'rpa-select';
        select.dataset.rpaProductField = 'business-area';
        const placeholder = el('option', undefined, [uiText('Choose a business area')]);
        placeholder.setAttribute('value', '');
        select.append(placeholder);
        for (const area of areas) {
            const option = el('option', undefined, [uiText(`${area.label} · ${String(area.entityCount)} entities`)]);
            option.setAttribute('value', area.selector ?? area.profileName);
            select.append(option);
        }
        select.value = ctx.ui.businessArea || '';
        select.addEventListener('change', () => {
            ctx.ui.businessArea = select.value;
            ctx.rerender();
        });
        selectedArea = select.value;
        areaField.append(select);
        if (areas.length === 0) {
            areaField.append(hint(uiText('No business area yet — annotate this page first.')));
            areaField.append(
                button(
                    'Annotate this page',
                    () => {
                        ctx.commands.openAnnotate();
                    },
                    'ghost',
                    { dataAction: 'teach-annotate' },
                ),
            );
        }
        root.append(card([areaField]));
    }

    const startDisabled = isMutationDisabled(ctx) || (isStructured && selectedArea.length === 0);
    const startRow = el('div', 'rpa-row');
    startRow.append(
        button(
            'Start Teaching',
            () => {
                const area = isStructured && selectedArea.length > 0 ? selectedArea : undefined;
                if (!isStructured) {ctx.ui.demonstrationName = '';}
                ctx.commands.startTeach(ctx.ui.teachKind, area);
            },
            'primary',
            { disabled: startDisabled, dataAction: 'start-teach' },
        ),
    );
    root.append(startRow);

    renderTeachStatus(root, ctx);
};

export const renderAnnotateSurface = (root: HTMLElement, ctx: SurfaceContext): void => {
    const annotate = ctx.view.authoring?.annotate;
    if (ctx.view.reservation === 'annotate' || annotate?.active) {
        const cardBody: Array<Node | string> = [];
        if (!annotate) {
            cardBody.push(
                statusLine('…', 'Restoring annotation activity', 'info', true),
                muted(uiText('This workspace is reserved for annotation. The canvas state is being restored.')),
            );
        } else if (!annotate.canvasOpen) {
            cardBody.push(
                statusLine('⚠', 'Annotation is active, but the canvas is closed', 'waiting'),
                muted(uiText('Reopen the canvas to continue editing this page.')),
            );
        } else {
            cardBody.push(statusLine('✎', 'Annotating on the page', 'info'));
            if (annotate.stage) {
                cardBody.push(muted(uiText(`Stage: ${annotate.stage}`)));
            }
            if (annotate.dirty) {
                cardBody.push(statusLine('●', 'Unsaved changes', 'warning'));
            } else {
                cardBody.push(muted(uiText('No unsaved changes reported by the canvas.')));
            }
        }
        if (annotate?.savedSummary) {
            const summary = annotate.savedSummary;
            cardBody.push(
                statusLine('✓', 'Page Knowledge saved', 'success'),
                muted(summary.entityCount === undefined
                    ? summary.profileName
                    : uiText(`${summary.profileName} · ${String(summary.entityCount)} objects`)),
            );
        }
        const row = el('div', 'rpa-row');
        if (!annotate?.canvasOpen) {
            row.append(
                button('Reopen Annotator', () => {ctx.commands.openAnnotate();}, 'primary', {
                    dataAction: 'open-annotator',
                }),
            );
        }
        row.append(
            button(annotate?.dirty ? 'Discard & Close' : 'Close Activity', () => {ctx.commands.closeAnnotate();}, annotate?.dirty ? 'danger' : 'ghost', {
                dataAction: 'close-annotator',
            }),
        );
        if (annotate?.dirty) {
            cardBody.push(hint(uiText('Closing now discards changes that have not been saved in the canvas.')));
        }
        cardBody.push(row);
        root.append(card(cardBody));
        return;
    }

    const cardBody: Array<Node | string> = [
        muted(uiText('Open the annotator canvas to label this page’s business objects into Page Knowledge.')),
    ];
    if (annotate?.active && !annotate.canvasOpen) {
        cardBody.push(
            statusLine('⚠', 'Annotation activity is owned by this panel but the canvas is not open on this page', 'waiting'),
        );
    }
    if (annotate?.canvasOpen) {
        cardBody.push(statusLine('✎', 'Annotating on the page', 'info'));
        if (annotate.stage) {
            cardBody.push(muted(uiText(`Stage: ${annotate.stage}`)));
        }
        if (annotate.dirty) {
            cardBody.push(muted(uiText('Unsaved changes in the canvas.')));
        }
    }
    if (annotate?.savedSummary) {
        const summary = annotate.savedSummary;
        cardBody.push(
            muted(summary.entityCount === undefined
                ? uiText(`Saved Page Knowledge: ${summary.profileName}`)
                : uiText(`Saved Page Knowledge: ${summary.profileName} · ${String(summary.entityCount)} objects`)),
        );
    }
    const row = el('div', 'rpa-row');
    row.append(
        button(
            annotate?.active && !annotate.canvasOpen ? 'Reopen Annotator' : 'Open Annotator',
            () => { ctx.commands.openAnnotate(); },
            'primary',
            { dataAction: 'open-annotator' },
        ),
    );
    if (annotate?.active) {
        row.append(
            button('Close Activity', () => { ctx.commands.closeAnnotate(); }, 'ghost', { dataAction: 'close-annotator' }),
        );
    }
    cardBody.push(row);
    root.append(card(cardBody));
};