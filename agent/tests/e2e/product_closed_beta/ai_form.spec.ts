import {test, expect} from '@playwright/test';
import {sendControlEval} from '../../../src/interface/control/client';
import {startFixtureServer} from '../../helpers/server';
import {pollProduct, startClosedBetaSession} from '../../helpers/product_closed_beta/session';
import {
    parseCaptureResolveTarget,
    parseProgramOutcome,
    startClosedBetaFauxModel,
    wireText,
    wireTool,
} from '../../helpers/product_closed_beta/faux_model_server';

const profile = '/step_actions/customer_profile.html';

test('a product task fills two fields and submits once on the originating tab', async () => {
    test.setTimeout(180_000);
    const selectors = ['#customerName', '#contactName', '#saveBtn'];
    const targets: NonNullable<ReturnType<typeof parseCaptureResolveTarget>>[] = [];
    const outcomes: Array<{status: string; reason?: string; code?: string}> = [];
    const fixture = await startFixtureServer();
    const faux = await startClosedBetaFauxModel({script: ({lastTool, lastUser}) => {
        if (lastUser === 'Reply with OK.') {return wireText('OK');}
        if (!lastTool) {return wireTool('browser.snapshot', {});}
        if (lastTool.toolName === 'browser.snapshot') {
            return wireTool('browser.capture_resolve', {selector: selectors[0]});
        }
        if (lastTool.toolName === 'browser.capture_resolve') {
            const target = parseCaptureResolveTarget(lastTool.text);
            if (!target) {throw new Error('expected an observed form target');}
            targets.push(target);
            if (targets.length < selectors.length) {
                return wireTool('browser.capture_resolve', {selector: selectors[targets.length]});
            }
            return wireTool('agent.execute_program', {
                source: [
                    'fill input.customer with input.customerValue',
                    'fill input.contact with input.contactValue',
                    'click input.submit',
                    'output customer = input.customerValue',
                ].join('\n'),
                input: {
                    customer: targets[0], contact: targets[1], submit: targets[2],
                    customerValue: '测试客户', contactValue: '测试联系人',
                },
            });
        }
        const outcome = parseProgramOutcome(lastTool.text);
        if (outcome) {outcomes.push({status: outcome.status, reason: outcome.pause?.reason, code: outcome.error?.code});}
        if (outcome?.status === 'paused' && outcome.pause?.reason === 'barrier') {
            return wireTool('debug.cross_barrier', {});
        }
        if (outcome?.status === 'paused' && outcome.pause?.reason === 'failure') {
            return wireTool('debug.rollback', {});
        }
        return wireText('Task finished');
    }});
    const session = await startClosedBetaSession({modelServer: faux, irreversibleApproval: 'allow'});
    try {
        const configured = {provider: faux.provider, model: faux.model, baseUrl: faux.baseUrl};
        const draft = await session.product({verb: 'testModel', ...configured, apiKey: 'draft-test-key'});
        expect(draft).toMatchObject({status: 'ok'});
        expect(faux.receivedAuthHeaders.at(-1) === 'Bearer draft-test-key').toBe(true);
        const saved = await session.product({verb: 'testModel', ...configured});
        expect(saved).toMatchObject({status: 'ok'});
        expect(faux.receivedAuthHeaders.at(-1) === 'Bearer closed-beta-key').toBe(true);
        expect(await session.product({verb: 'testModel', ...configured, baseUrl: `${fixture.baseURL}/v1`})).toEqual({status: 'missing_key'});
        expect(await session.product({verb: 'testModel', ...configured, baseUrl: `${fixture.baseURL}/v1`, apiKey: 'draft-test-key'})).toEqual({status: 'not_found'});

        const origin = 'form-origin';
        const other = 'form-other';
        const startUrl = `${fixture.baseURL}${profile}`;
        const tabs = await sendControlEval({source: `
            const {tabs} = ctx.resolveWorkspace('default');
            tabs.createTab({tabName: ${JSON.stringify(other)}});
            await tabs.createTabPage(${JSON.stringify(other)}, {startUrl: ${JSON.stringify(startUrl + '?other')}});
            tabs.createTab({tabName: ${JSON.stringify(origin)}});
            const page = await tabs.createTabPage(${JSON.stringify(origin)}, {startUrl: ${JSON.stringify(startUrl)}});
            await page.bringToFront();
            return await page.evaluate(() => document.visibilityState);
        `, timeoutMs: 15_000}, {endpoint: session.endpoint, timeoutMs: 15_000});
        expect(tabs.result, JSON.stringify(tabs)).toBe('visible');
        // Simulate a delayed activation notice without physically hiding the
        // page from which the user submits the Task.
        expect((await session.dispatch('tab.activated', {tabName: other})).type).toBe('tab.activated.result');
        const {taskId} = await session.product({verb: 'startTask', prompt: '填写客户和联系人，再保存', tabName: origin}) as {taskId: string};
        const view = await pollProduct(async () => {
            const task = await session.product({verb: 'taskView', taskId}) as {status: string; result?: {effectsCount?: number}};
            return task.status === 'running' ? null : task;
        }, 60_000);
        expect(view.status, JSON.stringify({view, outcomes})).toBe('completed');
        expect(view.result?.effectsCount).toBe(3);

        expect((await session.dispatch('tab.setActive', {tabName: other})).type).toBe('tab.setActive.result');
        expect(await session.evaluate(`return document.querySelector('#customerName')?.value`)).toBe('');
        expect((await session.dispatch('tab.setActive', {tabName: origin})).type).toBe('tab.setActive.result');
        const recorded = await session.evaluate(`return {
            customer: document.querySelector('#customerName')?.value,
            contact: document.querySelector('#contactName')?.value,
            saved: document.querySelector('#resultZone')?.dataset.saved,
            saves: [...document.querySelectorAll('#logContainer .log-row')].filter(row => row.textContent.includes('执行保存')).length
        }`);
        expect(recorded).toEqual({customer: '测试客户', contact: '测试联系人', saved: 'true', saves: 1});
    } finally {
        await session.close();
        await faux.close();
        await fixture.close();
    }
});
