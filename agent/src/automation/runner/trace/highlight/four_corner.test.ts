import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { highlightElementFourCorners } from './four_corner';
import { getDomTree, type DomTreeNode } from '../dom/getDomTree';

test('four corner highlight frames the target and leaves it readable', async () => {
    const browser = await chromium.launch({
        headless: true,
        chromiumSandbox: false,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    try {
        const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
        await page.setContent(`
            <style>
                #target { position: absolute; left: 100px; top: 80px; width: 220px; height: 60px;
                    background: #eef; }
            </style>
            <div id="target" style="outline: none; box-shadow: none;">Hello</div>
        `);
        const locator = page.locator('#target');
        const targetBox = await locator.boundingBox();
        assert.ok(targetBox);
        const styleBefore = await locator.evaluate((el) => ({
            outline: (el as HTMLElement).style.outline,
            boxShadow: (el as HTMLElement).style.boxShadow,
        }));

        const promise = highlightElementFourCorners(locator, 500);
        promise.catch(() => {});
        await page.waitForTimeout(60);
        assert.ok((await page.locator('.rpa-highlight-corner').count()) === 4);

        const corners = await page.locator('.rpa-highlight-corner').count();
        assert.equal(corners, 4);

        const styles = await locator.evaluate((el) => ({
            outline: (el as HTMLElement).style.outline,
            boxShadow: (el as HTMLElement).style.boxShadow,
        }));
        assert.deepEqual(styles, styleBefore);

        const cornerInfo = await page.locator('.rpa-highlight-corner').evaluateAll((nodes) =>
            nodes.map((node) => {
                const el = node as HTMLElement;
                const rect = el.getBoundingClientRect();
                const computed = getComputedStyle(el);
                return {
                    left: Math.round(rect.left),
                    top: Math.round(rect.top),
                    pointerEvents: computed.pointerEvents,
                    ignore: el.getAttribute('data-rpa-snapshot-ignore'),
                    width: rect.width,
                    height: rect.height,
                };
            }),
        );
        assert.equal(cornerInfo.length, 4);
        for (const info of cornerInfo) {
            assert.equal(info.pointerEvents, 'none');
            assert.equal(info.ignore, '1');
            assert.ok(info.width > 0 && info.height > 0);
        }

        const topLeft = cornerInfo[0];
        const targetLeft = targetBox.x - 2 - 16;
        const targetTop = targetBox.y - 2 - 16;
        assert.ok(Math.abs(topLeft.left - targetLeft) <= 2);
        assert.ok(Math.abs(topLeft.top - targetTop) <= 2);
        assert.equal(topLeft.width, 16);
        assert.equal(topLeft.height, 16);

        await promise;

        const after = await page.locator('.rpa-highlight-corner').count();
        assert.equal(after, 0);
        const styleEls = await page.locator('style[data-rpa-snapshot-ignore="1"]').count();
        assert.equal(styleEls, 0);
    } finally {
        await browser.close();
    }
});

test('Entity highlight geometry frames the Entity root bbox rather than an action member control bbox', async () => {
    const browser = await chromium.launch({
        headless: true,
        chromiumSandbox: false,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    try {
        const page = await browser.newPage({viewport: {width: 800, height: 600}});
        await page.setContent(`
            <div id="entity-root" style="position:absolute;left:90px;top:70px;width:340px;height:160px;background:#eef;">
                <button id="action-member" style="position:absolute;left:190px;top:90px;width:90px;height:32px;">Submit</button>
            </div>
        `);
        const root = page.locator('#entity-root');
        const member = page.locator('#action-member');
        const rootBox = await root.boundingBox();
        const memberBox = await member.boundingBox();
        assert.ok(rootBox);
        assert.ok(memberBox);
        assert.notEqual(rootBox.x, memberBox.x);
        assert.notEqual(rootBox.y, memberBox.y);

        const promise = highlightElementFourCorners(root, 350);
        promise.catch(() => {});
        await page.waitForTimeout(60);
        const topLeft = await page.locator('.rpa-highlight-corner').first().evaluate((node) => {
            const rect = (node as HTMLElement).getBoundingClientRect();
            return {left: Math.round(rect.left), top: Math.round(rect.top)};
        });
        const rootExpected = {left: rootBox.x - 2 - 16, top: rootBox.y - 2 - 16};
        const memberExpected = {left: memberBox.x - 2 - 16, top: memberBox.y - 2 - 16};
        assert.ok(Math.abs(topLeft.left - rootExpected.left) <= 2);
        assert.ok(Math.abs(topLeft.top - rootExpected.top) <= 2);
        assert.ok(Math.abs(topLeft.left - memberExpected.left) > 20, 'highlight must not collapse to the action member bbox');
        assert.ok(Math.abs(topLeft.top - memberExpected.top) > 20, 'highlight must not collapse to the action member bbox');
        await promise;
    } finally {
        await browser.close();
    }
});

test('four corner highlight cleans up when the target detaches', async () => {
    const browser = await chromium.launch({
        headless: true,
        chromiumSandbox: false,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    try {
        const page = await browser.newPage();
        await page.setContent('<div id="target">Hello</div>');
        const locator = page.locator('#target');

        const promise = highlightElementFourCorners(locator, 10000);
        promise.catch(() => {});
        await page.waitForTimeout(50);
        assert.ok((await page.locator('.rpa-highlight-corner').count()) > 0);

        await locator.evaluate((el) => { el.remove(); });
        await promise;

        assert.equal(await page.locator('.rpa-highlight-corner').count(), 0);
        assert.equal(await page.locator('style[data-rpa-snapshot-ignore="1"]').count(), 0);
    } finally {
        await browser.close();
    }
});

test('corners follow the target across viewport scroll during the highlight', async () => {
    const browser = await chromium.launch({
        headless: true,
        chromiumSandbox: false,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    try {
        const page = await browser.newPage({ viewport: { width: 800, height: 400 } });
        await page.setContent(`
            <div style="height:1200px"></div>
            <div id="target" style="position:absolute;left:150px;top:700px;width:200px;height:50px;background:#eef;">Hello</div>
        `);
        const locator = page.locator('#target');

        const promise = highlightElementFourCorners(locator, 1000);
        promise.catch(() => {});
        await page.waitForTimeout(80);
        const before = await page.evaluate(() => {
            const corner = document.querySelector('.rpa-highlight-corner') as HTMLElement;
            return { left: parseFloat(corner.style.left), top: parseFloat(corner.style.top) };
        });
        const boxBefore = await locator.boundingBox();
        assert.ok(boxBefore);
        assert.ok(Math.abs(before.left - (boxBefore.x - 2 - 16)) <= 2);
        assert.ok(Math.abs(before.top - (boxBefore.y - 2 - 16)) <= 2);

        await page.evaluate(() => { window.scrollTo(0, 400); });
        await page.waitForFunction(
            () => {
                const corner = document.querySelector<HTMLElement>('.rpa-highlight-corner');
                return corner !== null && parseFloat(corner.style.top) < 400;
            },
            { timeout: 2000 },
        );
        const after = await page.evaluate(() => {
            const corner = document.querySelector('.rpa-highlight-corner') as HTMLElement;
            return { left: parseFloat(corner.style.left), top: parseFloat(corner.style.top) };
        });
        const boxAfter = await locator.boundingBox();
        assert.ok(boxAfter);
        assert.ok(Math.abs(after.left - (boxAfter.x - 2 - 16)) <= 2);
        assert.ok(Math.abs(after.top - (boxAfter.y - 2 - 16)) <= 2);

        await promise;
        assert.equal(await page.locator('.rpa-highlight-corner').count(), 0);
    } finally {
        await browser.close();
    }
});

test('corner overlay is excluded from the trace DOM snapshot while active', async () => {
    const browser = await chromium.launch({
        headless: true,
        chromiumSandbox: false,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    try {
        const page = await browser.newPage();
        await page.setContent('<div id="target">Hello</div>');
        const locator = page.locator('#target');

        const promise = highlightElementFourCorners(locator, 500);
        promise.catch(() => {});
        await page.waitForTimeout(60);
        assert.equal(await page.locator('.rpa-highlight-corner').count(), 4);

        const tree = await getDomTree(page);
        assert.ok(tree);

        const hasRpaHighlightNode = (node: DomTreeNode): boolean => {
            if (node.attrs) {
                if (node.attrs['data-rpa-snapshot-ignore'] === '1') { return true; }
                if (node.attrs['data-rpa-panel'] === 'rpa-highlight') { return true; }
            }
            return node.children.some(hasRpaHighlightNode);
        };
        assert.equal(hasRpaHighlightNode(tree), false);

        await promise;
    } finally {
        await browser.close();
    }
});
