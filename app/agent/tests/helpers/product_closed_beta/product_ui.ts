import {sendControlEval} from '@rpa/control/channel';
import type {ClosedBetaSession} from './session';

const pagePrelude = (urlIncludes: string | undefined, timeoutMs: number): string => `
const workspace = ctx.resolveWorkspace(ctx.workspaceName || 'default');
const activeProductPage = workspace?.tabs?.getActiveTab?.()?.page;
if (!activeProductPage || activeProductPage.isClosed()) throw new Error('active product page is unavailable');
let page = activeProductPage;
${urlIncludes ? `
const targetPageDeadline = Date.now() + ${String(timeoutMs)};
while (true) {
    const match = activeProductPage.context().pages().find((candidate) => candidate.url().includes(${JSON.stringify(urlIncludes)}));
    if (match && !match.isClosed()) { page = match; break; }
    if (Date.now() >= targetPageDeadline) throw new Error('target product page is unavailable: ${urlIncludes}');
    await new Promise((resolve) => setTimeout(resolve, 50));
}
` : ''}
`;

/**
 * Product Workbench deliberately uses a closed ShadowRoot on ordinary pages.
 * Playwright locators must not pierce it: doing so would make the browser gate
 * test a different trust boundary from production. Test control therefore uses
 * the DevTools DOM domain for observation, while click/keyboard input is still
 * dispatched through Chromium so event.isTrusted/userActivation semantics stay
 * real.
 */
const cdpPrelude = `
const cdp = await page.context().newCDPSession(page);
await cdp.send('DOM.enable');

const cdpSearchRoot = async (selector) => {
    // QuerySelector only needs the live document root. Pulling the entire DOM
    // tree here made every UI sample serialize the whole business page even
    // though the closed Workbench root is resolved separately below.
    const cdpDocument = await cdp.send('DOM.getDocument', {depth: 1, pierce: true});
    const shadowMatch = /^(#[A-Za-z][A-Za-z0-9_-]*)\\s+([\\s\\S]+)$/u.exec(selector);
    if (!shadowMatch) {
        return {nodeId: cdpDocument.root.nodeId, selector};
    }
    const hostQuery = await cdp.send('DOM.querySelectorAll', {
        nodeId: cdpDocument.root.nodeId,
        selector: shadowMatch[1],
    });
    const hostNodeId = hostQuery.nodeIds[0];
    if (!hostNodeId) {
        return {nodeId: cdpDocument.root.nodeId, selector};
    }
    const described = await cdp.send('DOM.describeNode', {nodeId: hostNodeId, depth: 1, pierce: true});
    const shadowRoot = described.node.shadowRoots?.[0];
    if (!shadowRoot) {
        return {nodeId: cdpDocument.root.nodeId, selector};
    }
    return {nodeId: shadowRoot.nodeId, selector: shadowMatch[2]};
};

const cdpQueryAll = async (selector) => {
    let lastError = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
            const root = await cdpSearchRoot(selector);
            const result = await cdp.send('DOM.querySelectorAll', {nodeId: root.nodeId, selector: root.selector});
            return result.nodeIds;
        } catch (error) {
            lastError = error;
            await new Promise((resolve) => setTimeout(resolve, 20));
        }
    }
    throw lastError || new Error('CDP query failed: ' + selector);
};

const cdpResolveObjectId = async (nodeId) => {
    const resolved = await cdp.send('DOM.resolveNode', {nodeId});
    if (!resolved.object.objectId) throw new Error('CDP could not resolve UI node');
    return resolved.object.objectId;
};

const cdpCall = async (nodeId, functionDeclaration, args = []) => {
    const objectId = await cdpResolveObjectId(nodeId);
    const response = await cdp.send('Runtime.callFunctionOn', {
        objectId,
        functionDeclaration,
        arguments: args.map((value) => ({value})),
        returnByValue: true,
        awaitPromise: true,
    });
    if (response.exceptionDetails) {
        throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text || 'CDP UI evaluation failed');
    }
    return response.result.value;
};

const cdpIsVisible = async (nodeId) => {
    try {
        return Boolean(await cdpCall(
            nodeId,
            'function(){ if (!(this instanceof Element)) return false; const style = getComputedStyle(this); const box = this.getBoundingClientRect(); return style.display !== "none" && style.visibility !== "hidden" && box.width > 0 && box.height > 0; }',
        ));
    } catch {
        // Renderer refreshes can invalidate a DevTools node id between query
        // and inspection. Treat that sample as absent and re-query next poll.
        return false;
    }
};

const cdpFindVisible = async (selector) => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const nodeIds = await cdpQueryAll(selector);
        for (const nodeId of nodeIds) {
            if (await cdpIsVisible(nodeId)) return nodeId;
        }
        if (attempt < 4) await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return 0;
};
`;

const captureUiFailureContext = async (session: ClosedBetaSession): Promise<string> => {
    try {
        const response = await sendControlEval({
            source: `${pagePrelude(undefined, 5000)}\n${cdpPrelude}\ntry {
                const panelIds = await cdpQueryAll('#rpa-product-panel [data-rpa-product-panel]');
                const panelText = panelIds.length > 0
                    ? await cdpCall(panelIds[0], 'function(){ return (this.textContent || "").slice(0, 2000); }')
                    : '';
                return {url: page.url(), title: await page.title().catch(() => ''), panelText};
            } finally { await cdp.detach(); }`,
            workspaceName: session.workspaceName,
            timeoutMs: 5000,
        }, {endpoint: session.endpoint, timeoutMs: 5000});
        if (!response.ok) {return '';}
        const result = response.result as {url?: unknown; title?: unknown; panelText?: unknown} | undefined;
        const url = typeof result?.url === 'string' ? result.url : '';
        const title = typeof result?.title === 'string' ? result.title : '';
        const panelText = typeof result?.panelText === 'string' ? result.panelText : '';
        return `\npage=${url}${title ? ` title=${JSON.stringify(title)}` : ''}${panelText ? `\npanel=${JSON.stringify(panelText)}` : ''}`;
    } catch {
        return '';
    }
};

const runOnPage = async <T>(
    session: ClosedBetaSession,
    source: string,
    input?: unknown,
    timeoutMs = 15_000,
    urlIncludes?: string,
): Promise<T> => {
    const response = await sendControlEval({
        source: `${pagePrelude(urlIncludes, timeoutMs)}\n${cdpPrelude}\ntry {\n${source}\n} finally { await cdp.detach(); }`,
        workspaceName: session.workspaceName,
        ...(input === undefined ? {} : {input}),
        timeoutMs,
    }, {endpoint: session.endpoint, timeoutMs});
    if (!response.ok) {
        const context = await captureUiFailureContext(session);
        throw new Error(`product UI control failed: ${response.error?.message ?? 'unknown control error'}${context}`);
    }
    return response.result as T;
};

export const waitForUi = async (
    session: ClosedBetaSession,
    selector: string,
    state: 'attached' | 'detached' | 'visible' | 'hidden' = 'visible',
    timeoutMs = 15_000,
    urlIncludes?: string,
): Promise<void> => {
    await runOnPage(session, `
        const deadline = Date.now() + input.timeoutMs;
        while (true) {
            const nodeIds = await cdpQueryAll(input.selector);
            let visible = false;
            for (const nodeId of nodeIds) {
                if (await cdpIsVisible(nodeId)) { visible = true; break; }
            }
            const matches = input.state === 'attached'
                ? nodeIds.length > 0
                : input.state === 'detached'
                    ? nodeIds.length === 0
                    : input.state === 'visible'
                        ? visible
                        : nodeIds.length === 0 || !visible;
            if (matches) break;
            if (Date.now() >= deadline) {
                throw new Error('timeout waiting for ' + input.selector + ' to become ' + input.state);
            }
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        return true;
    `, {selector, state, timeoutMs}, timeoutMs + 2_000, urlIncludes);
};

export const clickUi = async (session: ClosedBetaSession, selector: string, urlIncludes?: string): Promise<void> => {
    await runOnPage(session, `
        let point = null;
        for (let attempt = 0; attempt < 5 && !point; attempt += 1) {
            try {
                const initialNodeId = await cdpFindVisible(input.selector);
                if (!initialNodeId) throw new Error('visible UI target not found: ' + input.selector);
                await cdpCall(initialNodeId, 'function(){ this.scrollIntoView({block: "center", inline: "center"}); }');
                const freshNodeId = await cdpFindVisible(input.selector);
                if (!freshNodeId) throw new Error('visible UI target disappeared: ' + input.selector);
                point = await cdpCall(freshNodeId, 'function(){ const box = this.getBoundingClientRect(); return {x: box.left + box.width / 2, y: box.top + box.height / 2}; }');
            } catch (error) {
                if (attempt === 4) throw error;
                await new Promise((resolve) => setTimeout(resolve, 25));
            }
        }
        if (!point) throw new Error('UI target did not stabilize: ' + input.selector);
        await cdp.send('Input.dispatchMouseEvent', {
            type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1,
        });
        await cdp.send('Input.dispatchMouseEvent', {
            type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1,
        });
        return true;
    `, {selector}, 15_000, urlIncludes);
};

export const fillUi = async (session: ClosedBetaSession, selector: string, value: string, urlIncludes?: string): Promise<void> => {
    await runOnPage(session, `
        const nodeId = await cdpFindVisible(input.selector);
        if (!nodeId) throw new Error('visible UI target not found: ' + input.selector);
        await cdpCall(nodeId, 'function(){ this.scrollIntoView({block: "center", inline: "center"}); this.focus(); }');
        const nativeTextControl = Boolean(await cdpCall(
            nodeId,
            'function(){ return this instanceof HTMLInputElement || this instanceof HTMLTextAreaElement; }',
        ));
        if (nativeTextControl) {
            await cdpCall(nodeId, 'function(){ this.select(); }');
            await cdp.send('Input.insertText', {text: input.value});
        } else {
            await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
            await page.keyboard.press('Backspace');
            await page.keyboard.insertText(input.value);
        }
        return true;
    `, {selector, value}, 15_000, urlIncludes);
};

export const selectUiByIndex = async (session: ClosedBetaSession, selector: string, index: number): Promise<void> => {
    await runOnPage(session, `
        const nodeId = await cdpFindVisible(input.selector);
        if (!nodeId) throw new Error('visible UI target not found: ' + input.selector);
        await cdpCall(nodeId, 'function(index){ if (!(this instanceof HTMLSelectElement)) throw new Error("target is not a select"); const option = this.options[index]; if (!option) throw new Error("select option index is out of range"); this.value = option.value; this.dispatchEvent(new Event("input", {bubbles: true})); this.dispatchEvent(new Event("change", {bubbles: true})); }', [input.index]);
        return true;
    `, {selector, index});
};

export const pressUi = async (
    session: ClosedBetaSession,
    selector: string,
    key: string,
    urlIncludes?: string,
): Promise<void> => {
    await runOnPage(session, `
        const nodeId = await cdpFindVisible(input.selector);
        if (!nodeId) throw new Error('visible UI target not found: ' + input.selector);
        await cdpCall(nodeId, 'function(){ this.scrollIntoView({block: "center", inline: "center"}); this.focus(); }');
        await page.keyboard.press(input.key);
        return true;
    `, {selector, key}, 15_000, urlIncludes);
};

/** Trusted browser key input without changing the current focus owner. */
export const pressBrowserKey = async (session: ClosedBetaSession, key: string): Promise<void> => {
    await runOnPage(session, `
        await page.keyboard.press(input.key);
        return true;
    `, {key});
};

/** Real Chromium IME composition on a closed-root text control. */
export const startImeCompositionUi = async (
    session: ClosedBetaSession,
    selector: string,
    text: string,
): Promise<void> => {
    await runOnPage(session, `
        const nodeId = await cdpFindVisible(input.selector);
        if (!nodeId) throw new Error('visible UI target not found: ' + input.selector);
        await cdpCall(nodeId, 'function(){ this.scrollIntoView({block: "center", inline: "center"}); this.focus(); }');
        await cdp.send('Input.imeSetComposition', {
            text: input.text,
            selectionStart: input.text.length,
            selectionEnd: input.text.length,
        });
        return true;
    `, {selector, text});
};

/** Resize the real Chromium viewport used by the extension-loaded product page. */
export const setBrowserViewport = async (
    session: ClosedBetaSession,
    width: number,
    height: number,
): Promise<void> => {
    await runOnPage(session, `
        await page.setViewportSize({width: input.width, height: input.height});
        return true;
    `, {width, height});
};

/** Reload the current real product page and keep the same browser tab/workspace identity. */
export const reloadBrowserPage = async (session: ClosedBetaSession): Promise<void> => {
    await runOnPage(session, `
        await page.reload({waitUntil: 'domcontentloaded'});
        return true;
    `, undefined, 30_000);
};

/** Real primary-pointer drag. Used for resize/drag ownership gates, never synthetic DOM dispatch. */
export const dragUi = async (
    session: ClosedBetaSession,
    selector: string,
    deltaX: number,
    deltaY = 0,
): Promise<void> => {
    await runOnPage(session, `
        const nodeId = await cdpFindVisible(input.selector);
        if (!nodeId) throw new Error('visible UI target not found: ' + input.selector);
        await cdpCall(nodeId, 'function(){ this.scrollIntoView({block: "center", inline: "center"}); }');
        const point = await cdpCall(nodeId, 'function(){ const box = this.getBoundingClientRect(); return {x: box.left + box.width / 2, y: box.top + box.height / 2}; }');
        await cdp.send('Input.dispatchMouseEvent', {
            type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1,
        });
        const steps = 6;
        for (let index = 1; index <= steps; index += 1) {
            await cdp.send('Input.dispatchMouseEvent', {
                type: 'mouseMoved',
                x: point.x + input.deltaX * index / steps,
                y: point.y + input.deltaY * index / steps,
                button: 'left',
                buttons: 1,
            });
        }
        await cdp.send('Input.dispatchMouseEvent', {
            type: 'mouseReleased',
            x: point.x + input.deltaX,
            y: point.y + input.deltaY,
            button: 'left', buttons: 0, clickCount: 1,
        });
        return true;
    `, {selector, deltaX, deltaY});
};

/** Real Chromium secondary click, preserving native contextmenu/isTrusted semantics. */
export const rightClickUi = async (session: ClosedBetaSession, selector: string): Promise<void> => {
    await runOnPage(session, `
        const nodeId = await cdpFindVisible(input.selector);
        if (!nodeId) throw new Error('visible UI target not found: ' + input.selector);
        await cdpCall(nodeId, 'function(){ this.scrollIntoView({block: "center", inline: "center"}); }');
        const point = await cdpCall(nodeId, 'function(){ const box = this.getBoundingClientRect(); return {x: box.left + box.width / 2, y: box.top + box.height / 2}; }');
        await cdp.send('Input.dispatchMouseEvent', {
            type: 'mousePressed', x: point.x, y: point.y, button: 'right', buttons: 2, clickCount: 1,
        });
        await cdp.send('Input.dispatchMouseEvent', {
            type: 'mouseReleased', x: point.x, y: point.y, button: 'right', buttons: 0, clickCount: 1,
        });
        return true;
    `, {selector});
};

export const uiText = async (session: ClosedBetaSession, selector = '#rpa-product-panel', urlIncludes?: string): Promise<string> =>
    await runOnPage<string>(session, `
        const nodeIds = await cdpQueryAll(input.selector);
        if (nodeIds.length === 0) return '';
        return await cdpCall(nodeIds[0], 'function(){ return this.textContent || ""; }');
    `, {selector}, 15_000, urlIncludes);

export const uiValue = async (session: ClosedBetaSession, selector: string, urlIncludes?: string): Promise<string> =>
    await runOnPage<string>(session, `
        const nodeIds = await cdpQueryAll(input.selector);
        if (nodeIds.length === 0) throw new Error('UI target not found: ' + input.selector);
        return await cdpCall(nodeIds[0], 'function(){ if (this instanceof HTMLInputElement || this instanceof HTMLTextAreaElement || this instanceof HTMLSelectElement) return this.value; if (this.classList.contains("cm-content") || this.getAttribute("contenteditable") === "true") return Array.from(this.querySelectorAll(":scope > .cm-line")).map((line) => line.textContent || "").join(String.fromCharCode(10)); throw new Error("product UI value target is neither a form control nor a CodeMirror content surface"); }');
    `, {selector}, 15_000, urlIncludes);

export const uiSelectedIndex = async (session: ClosedBetaSession, selector: string): Promise<number> =>
    await runOnPage<number>(session, `
        const nodeIds = await cdpQueryAll(input.selector);
        if (nodeIds.length === 0) throw new Error('UI target not found: ' + input.selector);
        return await cdpCall(nodeIds[0], 'function(){ if (!(this instanceof HTMLSelectElement)) throw new Error("product UI selected-index target is not a select"); return this.selectedIndex; }');
    `, {selector});

export const uiCount = async (session: ClosedBetaSession, selector: string, urlIncludes?: string): Promise<number> =>
    await runOnPage<number>(session, 'return (await cdpQueryAll(input.selector)).length;', {selector}, 15_000, urlIncludes);

export const browserPageCount = async (session: ClosedBetaSession, urlIncludes: string): Promise<number> =>
    await runOnPage<number>(
        session,
        'return page.context().pages().filter((candidate) => candidate.url().includes(input.urlIncludes)).length;',
        {urlIncludes},
    );

/** Security-only helpers: these deliberately create synthetic DOM events.
 * They must never be used to model a real user action. */
export const syntheticFillUi = async (session: ClosedBetaSession, selector: string, value: string): Promise<void> => {
    await runOnPage(session, `
        const nodeId = await cdpFindVisible(input.selector);
        if (!nodeId) throw new Error('visible UI target not found: ' + input.selector);
        await cdpCall(nodeId, 'function(value){ this.value = value; this.dispatchEvent(new InputEvent("input", {bubbles: true, inputType: "insertText", data: value})); }', [input.value]);
        return true;
    `, {selector, value});
};

export const syntheticClickUi = async (session: ClosedBetaSession, selector: string): Promise<void> => {
    await runOnPage(session, `
        const nodeId = await cdpFindVisible(input.selector);
        if (!nodeId) throw new Error('visible UI target not found: ' + input.selector);
        await cdpCall(nodeId, 'function(){ this.click(); }');
        return true;
    `, {selector});
};

export const syntheticPressUi = async (session: ClosedBetaSession, selector: string, key: string): Promise<void> => {
    await runOnPage(session, `
        const nodeId = await cdpFindVisible(input.selector);
        if (!nodeId) throw new Error('visible UI target not found: ' + input.selector);
        await cdpCall(nodeId, 'function(key){ this.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true})); }', [input.key]);
        return true;
    `, {selector, key});
};

export const uiAttribute = async (session: ClosedBetaSession, selector: string, name: string, urlIncludes?: string): Promise<string | null> =>
    await runOnPage<string | null>(session, `
        const nodeIds = await cdpQueryAll(input.selector);
        if (nodeIds.length === 0) return null;
        return await cdpCall(nodeIds[0], 'function(name){ return this.getAttribute(name); }', [input.name]);
    `, {selector, name}, 15_000, urlIncludes);

export const uiAttributeValues = async (
    session: ClosedBetaSession,
    selector: string,
    name: string,
    urlIncludes?: string,
): Promise<string[]> =>
    await runOnPage<string[]>(session, `
        const nodeIds = await cdpQueryAll(input.selector);
        const values = [];
        for (const nodeId of nodeIds) {
            const value = await cdpCall(nodeId, 'function(name){ return this.getAttribute(name); }', [input.name]);
            if (value !== null) values.push(String(value));
        }
        return values;
    `, {selector, name}, 15_000, urlIncludes);

export const uiMetric = async (
    session: ClosedBetaSession,
    selector: string,
): Promise<{width: number; height: number; scrollWidth: number; scrollHeight: number}> =>
    await runOnPage(session, `
        const nodeIds = await cdpQueryAll(input.selector);
        if (nodeIds.length === 0) throw new Error('UI target not found: ' + input.selector);
        return await cdpCall(nodeIds[0], 'function(){ const box = this.getBoundingClientRect(); return {width: box.width, height: box.height, scrollWidth: this.scrollWidth, scrollHeight: this.scrollHeight}; }');
    `, {selector});

export const uiRect = async (
    session: ClosedBetaSession,
    selector: string,
): Promise<{left: number; top: number; right: number; bottom: number; width: number; height: number}> =>
    await runOnPage(session, `
        const nodeId = await cdpFindVisible(input.selector);
        if (!nodeId) throw new Error('visible UI target not found: ' + input.selector);
        return await cdpCall(nodeId, 'function(){ const box = this.getBoundingClientRect(); return {left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height}; }');
    `, {selector});

export const uiFocused = async (session: ClosedBetaSession, selector: string): Promise<boolean> =>
    await runOnPage(session, `
        const nodeId = await cdpFindVisible(input.selector);
        if (!nodeId) return false;
        return Boolean(await cdpCall(nodeId, 'function(){ const root = this.getRootNode(); const active = root.activeElement; return active === this || (active instanceof Node && this.contains(active)); }'));
    `, {selector});

export const screenshotUi = async (session: ClosedBetaSession): Promise<Buffer> => {
    const base64 = await runOnPage<string>(session, `
        const nodeId = await cdpFindVisible('#rpa-product-panel [data-rpa-product-panel]');
        if (!nodeId) throw new Error('Workbench panel is not visible');
        const clip = await cdpCall(nodeId, 'function(){ this.scrollIntoView({block: "center", inline: "center"}); const box = this.getBoundingClientRect(); return {x: box.left + scrollX, y: box.top + scrollY, width: box.width, height: box.height}; }');
        const image = await page.screenshot({animations: 'disabled', clip});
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
        const hostIds = await cdpQueryAll('#rpa-product-panel');
        if (hostIds.length === 0) throw new Error('Workbench host is unavailable for axe');
        const described = await cdp.send('DOM.describeNode', {nodeId: hostIds[0], depth: 1, pierce: true});
        const shadowRoot = described.node.shadowRoots?.[0];
        if (!shadowRoot) throw new Error('Workbench closed ShadowRoot is unavailable for axe');
        const hostObjectId = await cdpResolveObjectId(hostIds[0]);
        const rootObjectId = await cdpResolveObjectId(shadowRoot.nodeId);
        const expose = await cdp.send('Runtime.callFunctionOn', {
            objectId: hostObjectId,
            functionDeclaration: 'function(root){ Object.defineProperty(this, "shadowRoot", {configurable: true, get: () => root}); }',
            arguments: [{objectId: rootObjectId}],
            returnByValue: true,
        });
        if (expose.exceptionDetails) {
            throw new Error(expose.exceptionDetails.exception?.description || expose.exceptionDetails.text || 'axe closed-root instrumentation failed');
        }
        try {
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
        } finally {
            await cdp.send('Runtime.callFunctionOn', {
                objectId: hostObjectId,
                functionDeclaration: 'function(){ delete this.shadowRoot; }',
                returnByValue: true,
            }).catch(() => undefined);
        }
    `, undefined, 30_000);
