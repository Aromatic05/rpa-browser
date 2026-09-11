/**
 * Authoring overlays (AgentProductUI §9.4): Teach and Annotate as resource
 * authoring operations. While a standalone Teach/Annotate owns the workspace
 * reservation, the overlay temporarily replaces the document area; it is not a
 * tab and not a product mode. Content is moved verbatim from the former
 * Teach/Annotate surfaces.
 */
import type { TeachKind } from "../contracts/product";
import { uiText } from "../ui/ui_locale";
import {
    button,
    card,
    el,
    fieldLabel,
    hint,
    isMutationDisabled,
    muted,
    statusLine,
} from "../ui/common";
import type { DocumentContext } from "../shell/context";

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

const renderAuthoringOperation = (
    root: HTMLElement,
    operation: NonNullable<NonNullable<DocumentContext['view']['authoring']>['teach']>['operation']
        | NonNullable<NonNullable<DocumentContext['view']['authoring']>['annotate']>['operation']
        | undefined,
    pendingLabel: string,
): void => {
    if (!operation || operation.status === 'succeeded') {return;}
    if (operation.status === 'pending') {
        root.append(card([statusLine('…', pendingLabel, 'info', true)]));
        return;
    }
    root.append(card([
        statusLine('⚠', 'Action could not be completed', 'waiting'),
        muted(uiText(operation.fault.message)),
    ]));
};

const renderTeachStatus = (root: HTMLElement, ctx: DocumentContext): void => {
    const teach = ctx.view.authoring?.teach;
    if (!teach) {
        return;
    }
    renderAuthoringOperation(root, teach.operation, 'Updating teaching activity…');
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
    if (teach.phase === 'setup' && ctx.view.activity.kind === 'teach') {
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

export const renderTeachOverlay = (root: HTMLElement, ctx: DocumentContext): void => {
    if (ctx.view.activity.kind === 'teach') {
        const teach = ctx.view.authoring?.teach;
        if (teach) {
            renderTeachStatus(root, ctx);
        } else {
            root.append(card([
                statusLine('…', 'Restoring teaching activity', 'info', true),
                muted(uiText('This workspace is reserved for teaching. The activity state is being restored.')),
                button('End Teaching', () => { ctx.commands.discardTeach(); }, 'ghost', { dataAction: 'end-teach' }),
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
                if (option.value === 'demonstration') { ctx.ui.demonstrationName = ''; }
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
                if (!isStructured) { ctx.ui.demonstrationName = ''; }
                ctx.commands.startTeach(ctx.ui.teachKind, area);
            },
            'primary',
            { disabled: startDisabled, dataAction: 'start-teach' },
        ),
    );
    root.append(startRow);

    renderTeachStatus(root, ctx);
};

export const renderAnnotateOverlay = (root: HTMLElement, ctx: DocumentContext): void => {
    const annotate = ctx.view.authoring?.annotate;
    const fault = ctx.view.startFault?.owner === 'authoring' ? ctx.view.startFault : undefined;
    renderAuthoringOperation(root, annotate?.operation, 'Updating annotation…');
    if (ctx.view.activity.kind === 'annotate' || annotate?.active) {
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
        if (fault) {
            cardBody.push(
                statusLine('⚠', 'Annotator unavailable', 'waiting'),
                muted(uiText(fault.message)),
            );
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
                button('Reopen Annotator', () => { ctx.commands.openAnnotate(); }, 'primary', {
                    dataAction: 'open-annotator',
                }),
            );
        }
        row.append(
            button(annotate?.dirty ? 'Discard & Close' : 'Close Activity', () => { ctx.commands.closeAnnotate(); }, annotate?.dirty ? 'danger' : 'ghost', {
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
    if (fault) {
        cardBody.push(
            statusLine('⚠', 'Annotator unavailable', 'waiting'),
            muted(uiText(fault.message)),
        );
    }
    const row = el('div', 'rpa-row');
    row.append(
        button(
            'Open Annotator',
            () => { ctx.commands.openAnnotate(); },
            'primary',
            { dataAction: 'open-annotator' },
        ),
    );
    cardBody.push(row);
    root.append(card(cardBody));
};
