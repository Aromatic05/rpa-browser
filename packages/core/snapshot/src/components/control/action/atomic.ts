import type { Locator, Page } from 'playwright';
import { resolveExecutableLocator } from '../../../indexes/locator/execute';
import { captureLocatorExecutionSnapshot } from '../capture/browser';
import { resolveAtomicActionTarget } from './target';
import type { RecordedTargetOptions } from './recorded_fallback';
import type { AtomicActionFailure, AtomicActionResult } from '../model/contracts';

export type AtomicTargetInput = RecordedTargetOptions & {
    nodeId?: string;
    selector?: string;
};

let hitTestPassThroughSequence = 0;

const SNAPSHOT_IGNORE_SELECTOR = '[data-rpa-snapshot-ignore]';
const SNAPSHOT_IGNORE_PASS_THROUGH_CSS = `
${SNAPSHOT_IGNORE_SELECTOR} {
    display: none !important;
    pointer-events: none !important;
}
${SNAPSHOT_IGNORE_SELECTOR} * {
    pointer-events: none !important;
}`;

export const withSnapshotIgnoredHitTestPassThrough = async <T>(
    page: Page,
    action: () => Promise<T>,
): Promise<T> => {
    const token = `atomic-${String(Date.now())}-${String(++hitTestPassThroughSequence)}`;
    await page.evaluate(({key, selector, passThroughCss}) => {
        const owner = window as Window & {
            __rpaAtomicHitTestPassThrough?: Map<string, HTMLStyleElement[]>;
        };
        const store = owner.__rpaAtomicHitTestPassThrough ??= new Map();
        const styles: HTMLStyleElement[] = [];
        const queue: Array<{root: Document | ShadowRoot; forceAll: boolean}> = [{root: document, forceAll: false}];
        const seenRoots = new Set<Document | ShadowRoot>();
        while (queue.length > 0) {
            const next = queue.pop();
            if (!next || seenRoots.has(next.root)) {continue;}
            seenRoots.add(next.root);
            const style = document.createElement('style');
            style.dataset.rpaAtomicPassThrough = key;
            style.textContent = next.forceAll
                ? ':host, * { pointer-events: none !important; }'
                : `${passThroughCss}\n:host([data-rpa-snapshot-ignore]), :host([data-rpa-snapshot-ignore]) * { pointer-events: none !important; }`;
            if (next.root instanceof Document) {next.root.documentElement.appendChild(style);}
            else {next.root.appendChild(style);}
            styles.push(style);
            for (const element of next.root.querySelectorAll('*')) {
                if (!element.shadowRoot) {continue;}
                const forceAll = next.forceAll
                    || element.matches(selector)
                    || element.closest(selector) !== null;
                queue.push({root: element.shadowRoot, forceAll});
            }
        }
        store.set(key, styles);
    }, {key: token, selector: SNAPSHOT_IGNORE_SELECTOR, passThroughCss: SNAPSHOT_IGNORE_PASS_THROUGH_CSS});
    try {
        return await action();
    } finally {
        try {
            await page.evaluate((key) => {
                const owner = window as Window & {
                    __rpaAtomicHitTestPassThrough?: Map<string, HTMLStyleElement[]>;
                };
                const store = owner.__rpaAtomicHitTestPassThrough;
                for (const style of store?.get(key) ?? []) {style.remove();}
                store?.delete(key);
                if (store?.size === 0) {delete owner.__rpaAtomicHitTestPassThrough;}
            }, token);
        } catch {
            // Navigation can destroy the document during a successful action.
            // The old chrome is gone with that document, so there is nothing to restore.
        }
    }
};

export const executeAtomicClick = async (
    page: Page,
    target: AtomicTargetInput,
    options: {
        timeoutMs?: number;
        button?: 'left' | 'right' | 'middle';
        double?: boolean;
    } = {},
): Promise<AtomicActionResult> => {
    const resolved = await resolveAtomicActionTarget(page, {
        ...target,
        requiredCapabilities: ['click', 'open_popup'],
    });
    if (!resolved.ok) {return resolved.error;}
    return await runAction(resolved.target.locator, resolved.target, async (locator) => {
        await withSnapshotIgnoredHitTestPassThrough(page, async () => {
            try {
                await locator.scrollIntoViewIfNeeded({ timeout: options.timeoutMs });
                await locator.waitFor({ state: 'visible', timeout: options.timeoutMs });
                await locator.click({
                    timeout: options.timeoutMs,
                    button: options.button,
                    clickCount: options.double ? 2 : 1,
                });
            } catch (error) {
                if (!isTimeoutError(error)) {throw error;}
                await clickAtVerifiedStablePoint(page, locator, options, error);
            }
        });
    });
};

export const executeAtomicFill = async (
    page: Page,
    target: AtomicTargetInput,
    value: string,
    options: { timeoutMs?: number } = {},
): Promise<AtomicActionResult> => {
    const resolved = await resolveAtomicActionTarget(page, {
        ...target,
        requiredCapabilities: ['fill'],
    });
    if (!resolved.ok) {return resolved.error;}
    return await runAction(resolved.target.locator, resolved.target, async (locator) => {
        await withSnapshotIgnoredHitTestPassThrough(page, async () => {
            await locator.waitFor({ state: 'visible', timeout: options.timeoutMs });
            await locator.fill(value, { timeout: options.timeoutMs });
            const actual = await readEditableValue(locator);
            if (actual !== value) {
                throw assertionError('filled value does not match after action', { expected: value, actual });
            }
        });
    });
};

export const executeAtomicSetChecked = async (
    page: Page,
    target: AtomicTargetInput,
    checked: boolean,
    options: { timeoutMs?: number } = {},
): Promise<AtomicActionResult> => {
    const resolved = await resolveAtomicActionTarget(page, {
        ...target,
        requiredCapabilities: ['toggle'],
    });
    if (!resolved.ok) {return resolved.error;}
    const control = resolved.target.control;
    let semanticLocator: Locator | undefined;
    if (control?.triggerNodeId && control.controlNodeId && control.triggerNodeId !== control.controlNodeId) {
        const semanticNodeId = control.controlNodeId;
        const locatorIds = resolved.target.snapshot.locators.byNodeId[semanticNodeId] ?? [];
        if (locatorIds.length === 0) {
            return {
                ...failure('ERR_UNRESOLVED', 'toggle control node has no canonical locator', {
                    nodeId: resolved.target.nodeId,
                    controlNodeId: semanticNodeId,
                }),
                effectExecution: 'not_started',
            };
        }
        if (locatorIds.length > 1) {
            return {
                ...failure('ERR_AMBIGUOUS', 'toggle control node has multiple canonical locators', {
                    nodeId: resolved.target.nodeId,
                    controlNodeId: semanticNodeId,
                    locatorIds,
                }),
                effectExecution: 'not_started',
            };
        }
        const executable = await resolveExecutableLocator(
            page,
            resolved.target.snapshot.observation,
            resolved.target.snapshot.locators,
            locatorIds[0],
            { refresh: () => captureLocatorExecutionSnapshot(page) },
        );
        if (executable.status !== 'resolved') {
            return {
                ...failure(
                    executable.status === 'stale'
                        ? 'ERR_STALE'
                        : executable.status === 'ambiguous'
                            ? 'ERR_AMBIGUOUS'
                            : 'ERR_UNRESOLVED',
                    executable.message,
                    { nodeId: resolved.target.nodeId, controlNodeId: semanticNodeId, locatorId: locatorIds[0] },
                ),
                effectExecution: 'not_started',
            };
        }
        semanticLocator = executable.locator;
    }
    return await runAction(resolved.target.locator, resolved.target, async (locator) => {
        await withSnapshotIgnoredHitTestPassThrough(page, async () => {
            await locator.scrollIntoViewIfNeeded({ timeout: options.timeoutMs });
            await locator.waitFor({state: 'visible', timeout: options.timeoutMs});
            if (semanticLocator) {
                const before = await readCheckedState(semanticLocator, options.timeoutMs);
                if (before !== checked) {
                    await locator.click({ timeout: options.timeoutMs });
                }
                const actual = await readCheckedState(semanticLocator, options.timeoutMs);
                if (actual !== checked) {
                    throw assertionError('checked state does not match after action', {expected: checked, actual});
                }
                return;
            }
            if (checked) {await locator.check({timeout: options.timeoutMs});}
            else {await locator.uncheck({timeout: options.timeoutMs});}
            const actual = await locator.isChecked({timeout: options.timeoutMs});
            if (actual !== checked) {
                throw assertionError('checked state does not match after action', {expected: checked, actual});
            }
        });
    });
};

export const executeAtomicType = async (
    page: Page,
    target: AtomicTargetInput,
    text: string,
    options: { timeoutMs?: number; delayMs?: number } = {},
): Promise<AtomicActionResult> => {
    const resolved = await resolveAtomicActionTarget(page, {
        ...target,
        requiredCapabilities: ['fill'],
    });
    if (!resolved.ok) {return resolved.error;}
    return await runAction(resolved.target.locator, resolved.target, async (locator) => {
        await withSnapshotIgnoredHitTestPassThrough(page, async () => {
            await locator.waitFor({ state: 'visible', timeout: options.timeoutMs });
            await locator.focus({ timeout: options.timeoutMs });
            await locator.pressSequentially(text, { delay: options.delayMs, timeout: options.timeoutMs });
        });
    });
};

export const executeAtomicHover = async (
    page: Page,
    target: AtomicTargetInput,
    options: { timeoutMs?: number } = {},
): Promise<AtomicActionResult> => {
    const resolved = await resolveAtomicActionTarget(page, target);
    if (!resolved.ok) {return resolved.error;}
    return await runAction(resolved.target.locator, resolved.target, async (locator) => {
        await withSnapshotIgnoredHitTestPassThrough(page, async () => {
            await locator.scrollIntoViewIfNeeded({ timeout: options.timeoutMs });
            await locator.waitFor({ state: 'visible', timeout: options.timeoutMs });
            await locator.hover({ timeout: options.timeoutMs });
        });
    });
};

export const executeAtomicPressKey = async (
    page: Page,
    target: AtomicTargetInput | undefined,
    key: string,
    options: { timeoutMs?: number } = {},
): Promise<AtomicActionResult> => {
    if (!key.trim()) {
        return failure('ERR_BAD_ARGS', 'key must be non-empty');
    }
    if (!target?.nodeId && !target?.selector && target?.framePath === undefined) {
        try {
            await page.keyboard.press(key);
            return { ok: true, nodeId: '', captureRevision: 0 };
        } catch (error) {
            return fromError(error);
        }
    }
    const resolved = await resolveAtomicActionTarget(page, {
        ...target,
        requiredCapabilities: ['focus'],
    });
    if (!resolved.ok) {return resolved.error;}
    return await runAction(resolved.target.locator, resolved.target, async (locator) => {
        await withSnapshotIgnoredHitTestPassThrough(page, async () => {
            await locator.waitFor({ state: 'visible', timeout: options.timeoutMs });
            await locator.focus({ timeout: options.timeoutMs });
            await page.keyboard.press(key);
        });
    });
};

const runAction = async (
    locator: Locator,
    target: {
        nodeId: string;
        snapshot: { observation: { identity: { captureRevision: number } } };
        control?: { ref: string };
        replayFallback?: true;
    },
    action: (locator: Locator) => Promise<void>,
): Promise<AtomicActionResult> => {
    try {
        await action(locator);
        return {
            ok: true,
            nodeId: target.nodeId,
            controlRef: target.control?.ref,
            captureRevision: target.snapshot.observation.identity.captureRevision,
            ...(target.replayFallback ? {replayFallback: true} : {}),
        };
    } catch (error) {
        return fromError(error);
    }
};

type AtomicHitSample = Readonly<{
    topFrame: boolean;
    visible: boolean;
    enabled: boolean;
    receivesPointer: boolean;
    rect: Readonly<{x: number; y: number; width: number; height: number}>;
}>;

const sampleAtomicHit = async (locator: Locator): Promise<AtomicHitSample> => await locator.evaluate((node) => {
    if (!(node instanceof Element)) {
        return {topFrame: false, visible: false, enabled: false, receivesPointer: false, rect: {x: 0, y: 0, width: 0, height: 0}};
    }
    const view = node.ownerDocument.defaultView;
    const enabled = !(
        (node instanceof HTMLButtonElement
            || node instanceof HTMLInputElement
            || node instanceof HTMLSelectElement
            || node instanceof HTMLTextAreaElement
            || node instanceof HTMLOptionElement
            || node instanceof HTMLOptGroupElement)
        && node.disabled
    );
    const candidates: Element[] = [node];
    if (node instanceof HTMLInputElement && (node.type === 'checkbox' || node.type === 'radio')) {
        const label = node.closest('label');
        if (label?.querySelectorAll('input[type="checkbox"], input[type="radio"]').length === 1) {
            candidates.push(label);
        }
    }

    let fallback: AtomicHitSample | undefined;
    for (const target of candidates) {
        const rect = target.getBoundingClientRect();
        const style = view?.getComputedStyle(target);
        const visible = rect.width > 0
            && rect.height > 0
            && style?.display !== 'none'
            && style?.visibility !== 'hidden'
            && style?.visibility !== 'collapse';
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        let hit = target.ownerDocument.elementFromPoint(centerX, centerY);
        while (hit?.shadowRoot) {
            const nested = hit.shadowRoot.elementFromPoint(centerX, centerY);
            if (!nested || nested === hit) {break;}
            hit = nested;
        }
        const sample: AtomicHitSample = {
            topFrame: view === view?.top,
            visible,
            enabled,
            receivesPointer: hit === target || (hit !== null && target.contains(hit)),
            rect: {x: rect.x, y: rect.y, width: rect.width, height: rect.height},
        };
        if (sample.visible && sample.receivesPointer) {return sample;}
        fallback ??= sample;
    }

    return fallback ?? {topFrame: false, visible: false, enabled: false, receivesPointer: false, rect: {x: 0, y: 0, width: 0, height: 0}};
});

const sameRect = (left: AtomicHitSample['rect'], right: AtomicHitSample['rect']): boolean =>
    Math.abs(left.x - right.x) <= 0.5
    && Math.abs(left.y - right.y) <= 0.5
    && Math.abs(left.width - right.width) <= 0.5
    && Math.abs(left.height - right.height) <= 0.5;

const clickAtVerifiedStablePoint = async (
    page: Page,
    locator: Locator,
    options: {button?: 'left' | 'right' | 'middle'; double?: boolean},
    originalError: unknown,
): Promise<void> => {
    await locator.evaluate((node) => {
        if (!(node instanceof Element)) {return;}
        const scrollTarget = node instanceof HTMLInputElement && (node.type === 'checkbox' || node.type === 'radio')
            ? (node.closest('label') ?? node)
            : node;
        scrollTarget.scrollIntoView({block: 'center', inline: 'center', behavior: 'auto'});
    });
    const first = await sampleAtomicHit(locator);
    await page.waitForTimeout(34);
    const second = await sampleAtomicHit(locator);
    if (
        !first.topFrame
        || !second.topFrame
        || !first.visible
        || !second.visible
        || !first.enabled
        || !second.enabled
        || !first.receivesPointer
        || !second.receivesPointer
        || !sameRect(first.rect, second.rect)
    ) {
        throw originalError;
    }
    const {rect} = second;
    if (rect.width <= 0 || rect.height <= 0) {throw originalError;}
    await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2, {
        button: options.button,
        clickCount: options.double ? 2 : 1,
    });
};

const isTimeoutError = (error: unknown): boolean => /timeout/i.test(error instanceof Error ? error.message : String(error));

const readCheckedState = async (locator: Locator, timeoutMs?: number): Promise<boolean> =>
    await locator.evaluate(
        (el) => el instanceof HTMLInputElement ? el.checked : el.getAttribute('aria-checked') === 'true',
        undefined,
        { timeout: timeoutMs },
    );

const readEditableValue = async (locator: Locator): Promise<string> => await locator.evaluate((node) => {
    if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement) {
        return node.value;
    }
    if (node instanceof HTMLElement && node.isContentEditable) {return node.textContent;}
    return '';
});

const assertionError = (message: string, details: Record<string, unknown>): Error & { actionDetails: Record<string, unknown> } => {
    const error = new Error(message) as Error & { actionDetails: Record<string, unknown> };
    error.name = 'AtomicActionAssertionError';
    error.actionDetails = details;
    return error;
};

const fromError = (error: unknown): AtomicActionFailure => {
    if (error instanceof Error && error.name === 'AtomicActionAssertionError') {
        const details = (error as Error & { actionDetails?: Record<string, unknown> }).actionDetails;
        return failure('ERR_ASSERTION_FAILED', error.message, details);
    }
    const message = error instanceof Error ? error.message : String(error);
    return failure(
        /timeout/i.test(message) ? 'ERR_TIMEOUT' : 'ERR_INTERNAL',
        message,
    );
};

const failure = (
    code: AtomicActionFailure['code'],
    message: string,
    details?: Record<string, unknown>,
): AtomicActionFailure => ({ ok: false, code, message, details });
