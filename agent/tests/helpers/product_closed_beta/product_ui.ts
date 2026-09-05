import {sendControlEval} from '../../../src/interface/control/client';
import type {ClosedBetaSession} from './session';

const pagePrelude = `
const workspace = ctx.resolveWorkspace(ctx.workspaceName || 'default');
const page = workspace?.tabs?.getActiveTab?.()?.page;
if (!page || page.isClosed()) throw new Error('active product page is unavailable');
`;

const runOnPage = async <T>(
    session: ClosedBetaSession,
    source: string,
    input?: unknown,
    timeoutMs = 15_000,
): Promise<T> => {
    const response = await sendControlEval({
        source: `${pagePrelude}\n${source}`,
        workspaceName: session.workspaceName,
        ...(input === undefined ? {} : {input}),
        timeoutMs,
    }, {endpoint: session.endpoint, timeoutMs});
    if (!response.ok) {
        throw new Error(`product UI control failed: ${response.error?.message ?? 'unknown control error'}`);
    }
    return response.result as T;
};

export const waitForUi = async (
    session: ClosedBetaSession,
    selector: string,
    state: 'attached' | 'detached' | 'visible' | 'hidden' = 'visible',
    timeoutMs = 15_000,
): Promise<void> => {
    await runOnPage(session, `
        await page.locator(input.selector).waitFor({state: input.state, timeout: input.timeoutMs});
        return true;
    `, {selector, state, timeoutMs}, timeoutMs + 2_000);
};

export const clickUi = async (session: ClosedBetaSession, selector: string): Promise<void> => {
    await runOnPage(session, `
        await page.locator(input.selector).click({timeout: 10_000});
        return true;
    `, {selector});
};

export const fillUi = async (session: ClosedBetaSession, selector: string, value: string): Promise<void> => {
    await runOnPage(session, `
        await page.locator(input.selector).fill(input.value, {timeout: 10_000});
        return true;
    `, {selector, value});
};

export const selectUiByIndex = async (session: ClosedBetaSession, selector: string, index: number): Promise<void> => {
    await runOnPage(session, `
        await page.locator(input.selector).selectOption({index: input.index});
        return true;
    `, {selector, index});
};

export const pressUi = async (session: ClosedBetaSession, selector: string, key: string): Promise<void> => {
    await runOnPage(session, `
        await page.locator(input.selector).press(input.key, {timeout: 10_000});
        return true;
    `, {selector, key});
};

export const uiText = async (session: ClosedBetaSession, selector = '#rpa-product-panel'): Promise<string> =>
    await runOnPage<string>(session, `
        return (await page.locator(input.selector).textContent()) || '';
    `, {selector});

export const uiValue = async (session: ClosedBetaSession, selector: string): Promise<string> =>
    await runOnPage<string>(session, `
        return await page.locator(input.selector).evaluate((element) => {
            if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) {
                return element.value;
            }
            if (element.classList.contains('cm-content') || element.getAttribute('contenteditable') === 'true') {
                return Array.from(element.querySelectorAll(':scope > .cm-line'))
                    .map((line) => line.textContent || '')
                    .join('\\n');
            }
            throw new Error('product UI value target is neither a form control nor a CodeMirror content surface');
        });
    `, {selector});

export const uiCount = async (session: ClosedBetaSession, selector: string): Promise<number> =>
    await runOnPage<number>(session, 'return await page.locator(input.selector).count();', {selector});

export const uiAttribute = async (session: ClosedBetaSession, selector: string, name: string): Promise<string | null> =>
    await runOnPage<string | null>(session, 'return await page.locator(input.selector).getAttribute(input.name);', {selector, name});

export const uiMetric = async (
    session: ClosedBetaSession,
    selector: string,
): Promise<{width: number; height: number; scrollWidth: number; scrollHeight: number}> =>
    await runOnPage(session, `
        return await page.locator(input.selector).evaluate((el) => {
            const box = el.getBoundingClientRect();
            return {
                width: box.width,
                height: box.height,
                scrollWidth: el.scrollWidth,
                scrollHeight: el.scrollHeight,
            };
        });
    `, {selector});

export const screenshotUi = async (session: ClosedBetaSession): Promise<Buffer> => {
    const base64 = await runOnPage<string>(session, `
        const image = await page.locator('#rpa-product-panel [data-rpa-product-panel]').screenshot({animations: 'disabled'});
        return image.toString('base64');
    `);
    return Buffer.from(base64, 'base64');
};

export type ProductAxeViolation = {
    id: string;
    impact: string | null;
    description: string;
    nodes: Array<{target: string[]; failureSummary?: string}>;
};

export const axeProductUi = async (session: ClosedBetaSession): Promise<ProductAxeViolation[]> =>
    await runOnPage<ProductAxeViolation[]>(session, `
        const imported = await import('@axe-core/playwright');
        const AxeBuilder = imported.default;
        const results = await new AxeBuilder({page}).include('#rpa-product-panel').analyze();
        return results.violations.map((violation) => ({
            id: violation.id,
            impact: violation.impact,
            description: violation.description,
            nodes: violation.nodes.map((node) => ({
                target: node.target.map(String),
                failureSummary: node.failureSummary || undefined,
            })),
        }));
    `, undefined, 30_000);
