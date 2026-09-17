import {expect, test} from '@playwright/test';
import {startFixtureServer} from '../../helpers/server';
import {buildCheckpointFormRule, saveEntityRule} from '../../helpers/product_closed_beta/entity_rules';
import {startClosedBetaSession, type ClosedBetaSession} from '../../helpers/product_closed_beta/session';
import {
    clickUi,
    fillUi,
    pressUi,
    uiCount,
    uiText,
    uiValue,
    waitForUi,
} from '../../helpers/product_closed_beta/product_ui';

const CHECKPOINT_PAGE = '/checkpoint_recorder.html';
const PANEL = '#rpa-product-panel [data-rpa-product-panel]';
const BODY = '#rpa-product-panel .rpa-body';
const BUSINESS_AREA = '#rpa-product-panel [data-rpa-product-field="business-area"]';
const LAUNCHER = '#rpa-product-panel [data-rpa-product-launcher="true"]';
const RECORDER = '#rpa-product-authoring';

type LibrarySummary = Readonly<{
    procedures?: readonly Readonly<{name: string; label?: string}>[];
    recoveries?: readonly Readonly<{name: string; label?: string}>[];
}>;

const openWorkbench = async (session: ClosedBetaSession, url: string): Promise<void> => {
    await session.openTab(url);
    await waitForUi(session, PANEL, 'visible', 30_000);
};

const openPaletteItem = async (session: ClosedBetaSession, key: string): Promise<void> => {
    await clickUi(session, '#rpa-product-panel [data-rpa-product-action="open-palette"]');
    await fillUi(
        session,
        '#rpa-product-panel [data-rpa-product-field="palette-filter"]',
        key.startsWith('command:') ? '>' : '',
    );
    await waitForUi(session, `#rpa-product-panel [data-rpa-product-palette-item="${key}"]`, 'visible', 30_000);
    await clickUi(session, `#rpa-product-panel [data-rpa-product-palette-item="${key}"]`);
};

const prepareStructuredTeach = async (
    session: ClosedBetaSession,
    kind: 'procedure' | 'recovery',
): Promise<void> => {
    await openPaletteItem(session, 'command:teach-procedure');
    await waitForUi(session, `#rpa-product-panel [data-rpa-product-field="teach-kind"][value="${kind}"]`, 'visible', 30_000);
    await clickUi(session, `#rpa-product-panel [data-rpa-product-field="teach-kind"][value="${kind}"]`);
    await waitForUi(session, BUSINESS_AREA, 'visible', 30_000);
    await pressUi(session, BUSINESS_AREA, 'ArrowDown');
    await expect.poll(async () => await uiValue(session, BUSINESS_AREA), {timeout: 10_000}).not.toBe('');
    await clickUi(session, '#rpa-product-panel [data-rpa-product-action="start-teach"]');
    await waitForUi(session, `${RECORDER} [data-rpa-checkpoint-action="start"]`, 'visible', 30_000);
    await clickUi(session, `${RECORDER} [data-rpa-checkpoint-action="start"]`);
    // The recorder intentionally auto-hides while recording; Workbench owns
    // the persistent Stop & Review control for this integrated product flow.
    await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="stop-teach"]', 'visible', 30_000);
    // Yield the page back to the user while recording. The right-docked
    // Workbench may cover application controls, so a real journey collapses it
    // before interacting with the business page.
    await clickUi(session, '#rpa-product-panel [data-rpa-product-action="collapse-panel"]');
    await waitForUi(session, LAUNCHER, 'visible', 30_000);
};

const finishStructuredTeach = async (
    session: ClosedBetaSession,
    name: string,
    expectedMappingCount?: number,
): Promise<void> => {
    await clickUi(session, LAUNCHER);
    await clickUi(session, '#rpa-product-panel [data-rpa-product-action="stop-teach"]');
    await waitForUi(session, `${RECORDER} [data-rpa-checkpoint-field="name"]`, 'visible', 30_000);
    if (expectedMappingCount !== undefined) {
        await expect.poll(async () => await uiCount(session, `${RECORDER} [data-rpa-checkpoint-map]`), {timeout: 30_000})
            .toBe(expectedMappingCount);
    }
    await fillUi(session, `${RECORDER} [data-rpa-checkpoint-field="name"]`, name);
    // Review is owned by the recorder surface itself. Use its visible Save
    // control; the Workbench review projection sits behind this overlay.
    await clickUi(session, `${RECORDER} [data-rpa-checkpoint-action="save"]`);
    await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="open-palette"]', 'visible', 30_000);
    await expect.poll(async () => {
        const view = await session.product({verb: 'workspaceView'}) as {activity?: {kind?: string}};
        return view.activity?.kind;
    }, {timeout: 30_000}).toBe('idle');
};

test.describe('product acceptance: structured Teach', () => {
    test.describe.configure({mode: 'serial', timeout: 300_000});

    test('Procedure: Quick Open → business area → recorder → review → save → Library reopen', async () => {
        const fixture = await startFixtureServer();
        const session = await startClosedBetaSession();
        const procedureLabel = 'acceptance-procedure';
        try {
            await saveEntityRule(session, buildCheckpointFormRule({
                profileName: 'acceptance-teach-procedure-area',
                fieldEffect: 'reversible',
                actionEffect: 'reversible',
            }));
            await openWorkbench(session, `${fixture.baseURL}${CHECKPOINT_PAGE}`);
            await prepareStructuredTeach(session, 'procedure');

            await fillUi(session, '#order-no', 'SO-TEACH-UI');
            await fillUi(session, '#buyer', 'UI Buyer');
            await clickUi(session, '#query-orders');
            await finishStructuredTeach(session, procedureLabel, 3);

            const summary = await session.product({verb: 'librarySummary'}) as LibrarySummary;
            const procedure = summary.procedures?.find((entry) => entry.label === procedureLabel);
            expect(procedure, JSON.stringify(summary)).toBeTruthy();

            await openPaletteItem(session, `procedure:${String(procedure?.name)}`);
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain(procedureLabel);
        } finally {
            await session.close();
            await fixture.close();
        }
    });

    test('Recovery: Quick Open → error area → recorder → review → save → Library reopen', async () => {
        const fixture = await startFixtureServer();
        const session = await startClosedBetaSession();
        const recoveryLabel = 'acceptance-recovery';
        try {
            await saveEntityRule(session, buildCheckpointFormRule({
                profileName: 'acceptance-teach-recovery-area',
                fieldEffect: 'reversible',
                actionEffect: 'reversible',
            }));
            await openWorkbench(session, `${fixture.baseURL}${CHECKPOINT_PAGE}`);
            await prepareStructuredTeach(session, 'recovery');

            await clickUi(session, '#query-orders');
            await finishStructuredTeach(session, recoveryLabel);

            const summary = await session.product({verb: 'librarySummary'}) as LibrarySummary;
            const recovery = summary.recoveries?.find((entry) => entry.label === recoveryLabel);
            expect(recovery, JSON.stringify(summary)).toBeTruthy();

            await openPaletteItem(session, `recovery:${String(recovery?.name)}`);
            await expect.poll(async () => await uiText(session, BODY), {timeout: 30_000}).toContain(recoveryLabel);
        } finally {
            await session.close();
            await fixture.close();
        }
    });

    test('Procedure Resource: dirty local edit → external revision → visible CAS conflict → Reload from disk', async () => {
        const fixture = await startFixtureServer();
        const session = await startClosedBetaSession();
        const procedureLabel = 'acceptance-resource-conflict';
        try {
            await saveEntityRule(session, buildCheckpointFormRule({
                profileName: 'acceptance-resource-conflict-area',
                fieldEffect: 'reversible',
                actionEffect: 'reversible',
            }));
            await openWorkbench(session, `${fixture.baseURL}${CHECKPOINT_PAGE}`);
            await prepareStructuredTeach(session, 'procedure');
            await fillUi(session, '#order-no', 'SO-CONFLICT-UI');
            await clickUi(session, '#query-orders');
            await finishStructuredTeach(session, procedureLabel, 2);

            const summary = await session.product({verb: 'librarySummary'}) as LibrarySummary;
            const procedure = summary.procedures?.find((entry) => entry.label === procedureLabel);
            expect(procedure, JSON.stringify(summary)).toBeTruthy();
            const procedureName = String(procedure?.name);

            await openPaletteItem(session, `procedure:${procedureName}`);
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-field="resource-source"]', 'visible', 30_000);

            const external = await session.product({
                verb: 'resourceOpen', kind: 'procedure', name: procedureName,
            }) as {documentId: string; draftSource?: string};
            const baseSource = external.draftSource ?? '';
            expect(baseSource.length).toBeGreaterThan(0);
            const localSource = `${baseSource.trimEnd()}\n\n`;
            const remoteSource = `${baseSource.trimEnd()}\n\n\n`;

            await fillUi(session, '#rpa-product-panel [data-rpa-product-field="resource-source"]', localSource);
            await expect.poll(
                async () => await uiCount(session, `#rpa-product-panel [data-rpa-product-tab="resource:procedure:${procedureName}"] .rpa-tab-dirty`),
                {timeout: 30_000},
            ).toBe(1);

            await session.product({verb: 'resourceUpdateDraft', documentId: external.documentId, source: remoteSource});
            const externalSave = await session.product({verb: 'resourceSave', documentId: external.documentId}) as {ok?: boolean};
            expect(externalSave.ok).toBe(true);
            const externalClose = await session.product({
                verb: 'resourceClose', documentId: external.documentId,
            }) as {ok?: boolean};
            expect(externalClose.ok).toBe(true);

            await pressUi(session, '#rpa-product-panel [data-rpa-product-field="resource-source"]', 'Control+S');
            await expect.poll(
                async () => await uiText(session, '#rpa-product-panel .rpa-editor-global-diagnostics'),
                {timeout: 30_000},
            ).toContain('This resource changed on disk. Reload before saving.');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="reload-resource"]', 'visible', 30_000);

            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="reload-resource"]');
            await expect.poll(
                async () => await uiValue(session, '#rpa-product-panel [data-rpa-product-field="resource-source"]'),
                {timeout: 30_000},
            ).toBe(remoteSource);
            await expect.poll(
                async () => await uiCount(session, `#rpa-product-panel [data-rpa-product-tab="resource:procedure:${procedureName}"] .rpa-tab-dirty`),
                {timeout: 30_000},
            ).toBe(0);
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-action="reload-resource"]', 'hidden', 30_000);
            expect(await uiText(session, '#rpa-product-panel .rpa-editor-global-diagnostics')).not.toContain('changed on disk');
        } finally {
            await session.close();
            await fixture.close();
        }
    });

    test('Procedure Resource: dirty close → Cancel → Save & Close → dirty close → Don\'t Save', async () => {
        const fixture = await startFixtureServer();
        const session = await startClosedBetaSession();
        const procedureLabel = 'acceptance-resource-close';
        try {
            await saveEntityRule(session, buildCheckpointFormRule({
                profileName: 'acceptance-resource-close-area',
                fieldEffect: 'reversible',
                actionEffect: 'reversible',
            }));
            await openWorkbench(session, `${fixture.baseURL}${CHECKPOINT_PAGE}`);
            await prepareStructuredTeach(session, 'procedure');
            await fillUi(session, '#order-no', 'SO-CLOSE-UI');
            await clickUi(session, '#query-orders');
            await finishStructuredTeach(session, procedureLabel, 2);

            const summary = await session.product({verb: 'librarySummary'}) as LibrarySummary;
            const procedure = summary.procedures?.find((entry) => entry.label === procedureLabel);
            expect(procedure, JSON.stringify(summary)).toBeTruthy();
            const procedureName = String(procedure?.name);
            const resourceTab = `#rpa-product-panel [data-rpa-product-tab="resource:procedure:${procedureName}"]`;
            const resourceClose = `#rpa-product-panel [data-rpa-product-tab-close="resource:procedure:${procedureName}"]`;
            const resourceSource = '#rpa-product-panel [data-rpa-product-field="resource-source"]';

            await openPaletteItem(session, `procedure:${procedureName}`);
            await waitForUi(session, resourceSource, 'visible', 30_000);
            const baseSource = await uiValue(session, resourceSource);
            expect(baseSource.length).toBeGreaterThan(0);
            const savedSource = `${baseSource.trimEnd()}\n\n`;

            await fillUi(session, resourceSource, savedSource);
            await expect.poll(async () => await uiCount(session, `${resourceTab} .rpa-tab-dirty`), {timeout: 30_000}).toBe(1);
            await clickUi(session, resourceClose);
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-unsaved-dialog]', 'visible', 30_000);

            // Cancel must preserve the exact editor buffer and leave the dirty
            // Resource open. A close confirmation is not permission to mutate.
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="cancel-close-resource"]');
            await waitForUi(session, '#rpa-product-panel [data-rpa-product-unsaved-dialog]', 'hidden', 30_000);
            expect(await uiCount(session, resourceTab)).toBe(1);
            expect(await uiValue(session, resourceSource)).toBe(savedSource);
            expect(await uiCount(session, `${resourceTab} .rpa-tab-dirty`)).toBe(1);

            // Save & Close persists the current draft before removing the tab.
            await clickUi(session, resourceClose);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="save-close-resource"]');
            await waitForUi(session, resourceTab, 'hidden', 30_000);
            await openPaletteItem(session, `procedure:${procedureName}`);
            await expect.poll(async () => await uiValue(session, resourceSource), {timeout: 30_000}).toBe(savedSource);
            expect(await uiCount(session, `${resourceTab} .rpa-tab-dirty`)).toBe(0);

            // A later discarded edit must not overwrite the last explicit save.
            const discardedSource = `${savedSource.trimEnd()}\n\n\n`;
            await fillUi(session, resourceSource, discardedSource);
            await expect.poll(async () => await uiCount(session, `${resourceTab} .rpa-tab-dirty`), {timeout: 30_000}).toBe(1);
            await clickUi(session, resourceClose);
            await clickUi(session, '#rpa-product-panel [data-rpa-product-action="discard-close-resource"]');
            await waitForUi(session, resourceTab, 'hidden', 30_000);
            await openPaletteItem(session, `procedure:${procedureName}`);
            await expect.poll(async () => await uiValue(session, resourceSource), {timeout: 30_000}).toBe(savedSource);
            expect(await uiCount(session, `${resourceTab} .rpa-tab-dirty`)).toBe(0);
        } finally {
            await session.close();
            await fixture.close();
        }
    });
});
