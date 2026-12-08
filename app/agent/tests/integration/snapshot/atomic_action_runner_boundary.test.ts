import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import {captureControlSnapshot} from '@rpa/snapshot/control';

const executorPaths = {
    click: '../../../../../packages/agent/runner/src/steps/executors/click.ts',
    fill: '../../../../../packages/agent/runner/src/steps/executors/fill.ts',
    type: '../../../../../packages/agent/runner/src/steps/executors/type.ts',
    hover: '../../../../../packages/agent/runner/src/steps/executors/hover.ts',
    pressKey: '../../../../../packages/agent/runner/src/steps/executors/press_key.ts',
    scroll: '../../../../../packages/agent/runner/src/steps/executors/scroll.ts',
    screenshot: '../../../../../packages/agent/runner/src/steps/executors/take_screenshot.ts',
    drag: '../../../../../packages/agent/runner/src/steps/executors/drag_and_drop.ts',
};

const importExecutors = async () => ({
    click: (await import(executorPaths.click)).executeBrowserClick,
    fill: (await import(executorPaths.fill)).executeBrowserFill,
    type: (await import(executorPaths.type)).executeBrowserType,
    hover: (await import(executorPaths.hover)).executeBrowserHover,
    pressKey: (await import(executorPaths.pressKey)).executeBrowserPressKey,
    scroll: (await import(executorPaths.scroll)).executeBrowserScroll,
    screenshot: (await import(executorPaths.screenshot)).executeBrowserTakeScreenshot,
    drag: (await import(executorPaths.drag)).executeBrowserDragAndDrop,
});

const createDeps = (page: import('playwright').Page, candidateClickTimeoutMs = 1000) => {
    const tab = { name: 'tab', page };
    const workspace = {
        name: 'workspace',
        tabs: {
            getActiveTab: () => tab,
            listTabs: () => [tab],
            setActiveTab: () => undefined,
        },
        browserSession: {
            start: async () => undefined,
            pageRegistry: {},
        },
    };
    return {
        workspace: () => workspace,
        runtime: {
            awaitExecutableTab: async () => ({}),
            resolveBinding: async () => ({ page }),
        },
        config: {
            waitPolicy: {
                pageReadyTimeoutMs: 1000,
                visibleTimeoutMs: 1000,
                candidateClickTimeoutMs,
                interactionTimeoutMs: 3000,
                highlightBeforeActionMs: 0,
            },
            humanPolicy: {
                enabled: false,
                clickDelayMsRange: { min: 0, max: 0 },
                typeDelayMsRange: { min: 0, max: 0 },
            },
        },
    };
};

const nodeById = (snapshot: Awaited<ReturnType<typeof captureControlSnapshot>>, id: string): string => {
    const nodeId = Object.keys(snapshot.observation.nodes).find((candidate) => snapshot.observation.attributes[candidate]?.id === id);
    assert.ok(nodeId, `node ${id} not found`);
    return nodeId;
};

test('click fill type hover and targeted press_key execute through V2 canonical locators', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.setContent(`
          <button id="Action">Run</button>
          <input id="Name" value="">
          <input id="RadioA" type="radio" name="choice" value="A">
          <input id="RadioB" type="radio" name="choice" value="B">
          <script>
            const button = document.querySelector('#Action');
            button.addEventListener('click', () => button.dataset.clicked = 'true');
            button.addEventListener('mouseenter', () => button.dataset.hovered = 'true');
            const input = document.querySelector('#Name');
            input.addEventListener('keydown', (event) => input.dataset.lastKey = event.key);
          </script>
        `);
        const executors = await importExecutors();
        const deps = createDeps(page);
        const snapshot = await captureControlSnapshot(page);
        const buttonNodeId = nodeById(snapshot, 'Action');
        const inputNodeId = nodeById(snapshot, 'Name');
        const radioBNodeId = nodeById(snapshot, 'RadioB');

        const click = await executors.click({
            id: 'click', name: 'browser.click', args: { nodeId: buttonNodeId },
        } as never, deps as never, 'workspace');
        assert.equal(click.ok, true);
        assert.equal(await page.locator('#Action').getAttribute('data-clicked'), 'true');

        const radioClick = await executors.click({
            id: 'radio-click', name: 'browser.click', args: { nodeId: radioBNodeId },
        } as never, deps as never, 'workspace');
        assert.equal(radioClick.ok, true);
        assert.equal(await page.locator('#RadioB').isChecked(), true);
        assert.equal(await page.locator('#RadioA').isChecked(), false);

        const fill = await executors.fill({
            id: 'fill', name: 'browser.fill', args: { nodeId: inputNodeId, value: 'Alice' },
        } as never, deps as never, 'workspace');
        assert.equal(fill.ok, true);
        assert.equal(await page.locator('#Name').inputValue(), 'Alice');

        const type = await executors.type({
            id: 'type', name: 'browser.type', args: { nodeId: inputNodeId, text: ' Bob' },
        } as never, deps as never, 'workspace');
        assert.equal(type.ok, true);
        assert.equal(await page.locator('#Name').inputValue(), 'Alice Bob');

        const hover = await executors.hover({
            id: 'hover', name: 'browser.hover', args: { nodeId: buttonNodeId },
        } as never, deps as never, 'workspace');
        assert.equal(hover.ok, true);
        assert.equal(await page.locator('#Action').getAttribute('data-hovered'), 'true');

        const press = await executors.pressKey({
            id: 'press', name: 'browser.press_key', args: { nodeId: inputNodeId, key: 'Enter' },
        } as never, deps as never, 'workspace');
        assert.equal(press.ok, true);
        assert.equal(await page.locator('#Name').getAttribute('data-last-key'), 'Enter');
    } finally {
        await browser.close();
    }
});

test('snapshot-ignored product chrome is hit-test transparent only during Agent pointer actions', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage({viewport: {width: 1000, height: 600}});
        await page.setContent(`
          <button id="Action" style="position:fixed;right:24px;top:100px;width:150px;height:48px">Run</button>
          <script>
            const button = document.querySelector('#Action');
            button.addEventListener('click', () => button.dataset.clickCount = String(Number(button.dataset.clickCount || 0) + 1));
            button.addEventListener('mouseenter', () => button.dataset.hovered = 'true');
          </script>
        `);
        await page.evaluate(() => {
            const host = document.createElement('div');
            host.id = 'rpa-product-panel';
            host.setAttribute('data-rpa-snapshot-ignore', 'true');
            host.style.position = 'fixed';
            host.style.top = '0';
            host.style.right = '0';
            host.style.height = '100vh';
            host.style.zIndex = '2147483647';
            host.style.pointerEvents = 'none';
            const shadow = host.attachShadow({mode: 'open'});
            const style = document.createElement('style');
            style.textContent = '.panel{position:fixed;right:0;top:0;width:400px;height:100vh;pointer-events:auto;background:#222}';
            const panel = document.createElement('div');
            panel.className = 'panel';
            panel.setAttribute('data-rpa-snapshot-ignore', 'true');
            panel.textContent = 'Product Workbench';
            shadow.append(style, panel);
            document.documentElement.appendChild(host);
        });

        await assert.rejects(
            () => page.locator('#Action').click({timeout: 250}),
            /intercepts pointer events|Timeout/u,
            'the real shadow panel demonstrates the physical hit-test conflict',
        );
        assert.equal(await page.locator('#Action').getAttribute('data-click-count'), null);

        const snapshot = await captureControlSnapshot(page);
        const buttonNodeId = nodeById(snapshot, 'Action');
        assert.equal(
            Object.values(snapshot.observation.attributes).some((attrs) => attrs?.id === 'rpa-product-panel'),
            false,
            'the same product chrome is absent from the Agent World',
        );
        const {click, hover} = await importExecutors();
        const deps = createDeps(page);
        const clicked = await click({
            id: 'click-through-product', name: 'browser.click', args: {nodeId: buttonNodeId},
        } as never, deps as never, 'workspace');
        assert.equal(clicked.ok, true, JSON.stringify(clicked.error));
        assert.equal(await page.locator('#Action').getAttribute('data-click-count'), '1');

        const hovered = await hover({
            id: 'hover-through-product', name: 'browser.hover', args: {nodeId: buttonNodeId},
        } as never, deps as never, 'workspace');
        assert.equal(hovered.ok, true, JSON.stringify(hovered.error));
        assert.equal(await page.locator('#Action').getAttribute('data-hovered'), 'true');
        assert.deepEqual(await page.evaluate(() => {
            const host = document.querySelector('#rpa-product-panel') as HTMLElement;
            const panel = host.shadowRoot!.querySelector('.panel') as HTMLElement;
            return {
                hostInline: host.style.pointerEvents,
                panelInline: panel.style.pointerEvents,
                panelComputed: getComputedStyle(panel).pointerEvents,
            };
        }), {hostInline: 'none', panelInline: '', panelComputed: 'auto'}, 'human Workbench hit testing is exactly restored');

        await page.evaluate(() => {
            const blocker = document.createElement('div');
            blocker.id = 'business-modal';
            blocker.style.cssText = 'position:fixed;right:0;top:0;width:400px;height:100vh;z-index:2147483646;background:rgba(0,0,0,.1)';
            document.body.appendChild(blocker);
        });
        const blocked = await click({
            id: 'click-blocked-by-business-modal', name: 'browser.click', args: {selector: '#Action'},
        } as never, deps as never, 'workspace');
        assert.equal(blocked.ok, false);
        assert.equal(blocked.error?.code, 'ERR_TIMEOUT');
        assert.equal(await page.locator('#Action').getAttribute('data-click-count'), '1', 'ordinary business overlays are never bypassed');
    } finally {
        await browser.close();
    }
});

test('static pointer targets remain actionable under unrelated idempotent DOM churn', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage({viewport: {width: 1000, height: 600}});
        await page.setContent(`
          <button id="Action" style="position:fixed;left:20px;top:100px;width:200px;height:40px">Run</button>
          <input id="Name" style="position:fixed;left:20px;top:160px;width:200px;height:32px" value="">
          <div id="status">same</div>
          <script>
            const button = document.querySelector('#Action');
            const status = document.querySelector('#status');
            button.addEventListener('click', () => button.dataset.clicked = 'true');
            let frame = 0;
            const jitter = () => {
              frame += 1;
              button.style.transform = frame % 2 === 0 ? 'translateX(0px)' : 'translateX(0.25px)';
              window.__jitterFrame = requestAnimationFrame(jitter);
            };
            window.__jitterFrame = requestAnimationFrame(jitter);
            window.__churn = setInterval(() => {
              status.textContent = 'same';
              status.dataset.value = 'same';
            }, 10);
          </script>
        `);
        await assert.rejects(
            () => page.locator('#Action').click({trial: true, timeout: 80}),
            /Timeout/u,
            'the fixture must exercise Playwright stable-actionability starvation',
        );
        const snapshot = await captureControlSnapshot(page);
        const buttonNodeId = nodeById(snapshot, 'Action');
        const inputNodeId = nodeById(snapshot, 'Name');
        const {click, fill} = await importExecutors();
        const result = await click({
            id: 'click-through-idempotent-churn', name: 'browser.click', args: {nodeId: buttonNodeId},
        } as never, createDeps(page, 80) as never, 'workspace');
        assert.equal(result.ok, true, JSON.stringify(result.error));
        assert.equal(await page.locator('#Action').getAttribute('data-clicked'), 'true');
        const filled = await fill({
            id: 'fill-through-idempotent-churn', name: 'browser.fill', args: {nodeId: inputNodeId, value: 'stable-value'},
        } as never, createDeps(page, 80) as never, 'workspace');
        assert.equal(filled.ok, true, JSON.stringify(filled.error));
        assert.equal(await page.locator('#Name').inputValue(), 'stable-value');
    } finally {
        await browser.close();
    }
});

test('consecutive selector fills recapture stable canonical targets', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage();
        await page.setContent('<input id="Order"><input id="Buyer">');
        const {fill} = await importExecutors();
        const deps = createDeps(page);

        for (let index = 0; index < 10; index += 1) {
            const order = await fill({
                id: `fill-order-${index}`, name: 'browser.fill', args: {selector: '#Order', value: `SO-${index}`},
            } as never, deps as never, 'workspace');
            assert.equal(order.ok, true, JSON.stringify(order.error));
            const buyer = await fill({
                id: `fill-buyer-${index}`, name: 'browser.fill', args: {selector: '#Buyer', value: `Buyer-${index}`},
            } as never, deps as never, 'workspace');
            assert.equal(buyer.ok, true, JSON.stringify(buyer.error));
        }

        assert.equal(await page.locator('#Order').inputValue(), 'SO-9');
        assert.equal(await page.locator('#Buyer').inputValue(), 'Buyer-9');
    } finally {
        await browser.close();
    }
});

test('basic actions reject ambiguous selectors without executing the first match', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.setContent(`
          <button class="same">A</button><button class="same">B</button>
          <script>for (const button of document.querySelectorAll('button')) button.addEventListener('click', () => button.dataset.clicked = 'true')</script>
        `);
        const { click } = await importExecutors();
        const result = await click({
            id: 'click', name: 'browser.click', args: { selector: '.same' },
        } as never, createDeps(page) as never, 'workspace');
        assert.equal(result.ok, false);
        assert.equal(result.error?.code, 'ERR_AMBIGUOUS');
        assert.deepEqual(await page.locator('.same').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-clicked'))), [null, null]);
    } finally {
        await browser.close();
    }
});


test('target scroll screenshot and drag-and-drop use V2 canonical locators', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 800, height: 500 } });
        await page.setContent(`
          <div style="height:1500px"></div>
          <button id="Far">Far target</button>
          <div id="Source" draggable="true" style="width:80px;height:40px">Source</div>
          <div id="Dest" style="width:120px;height:80px">Dest</div>
          <script>
            const dest = document.querySelector('#Dest');
            dest.addEventListener('dragover', (event) => event.preventDefault());
            dest.addEventListener('drop', (event) => { event.preventDefault(); dest.dataset.dropped = 'true'; });
          </script>
        `);
        const executors = await importExecutors();
        const deps = createDeps(page);
        const snapshot = await captureControlSnapshot(page);
        const farNodeId = nodeById(snapshot, 'Far');
        const sourceNodeId = nodeById(snapshot, 'Source');
        const destNodeId = nodeById(snapshot, 'Dest');

        const scroll = await executors.scroll({
            id: 'scroll', name: 'browser.scroll', args: { nodeId: farNodeId },
        } as never, deps as never, 'workspace');
        assert.equal(scroll.ok, true);
        assert.equal(await page.locator('#Far').evaluate((node) => {
            const rect = node.getBoundingClientRect();
            return rect.top >= 0 && rect.bottom <= window.innerHeight;
        }), true);

        const screenshot = await executors.screenshot({
            id: 'screenshot', name: 'browser.take_screenshot', args: { nodeId: farNodeId, inline: true },
        } as never, deps as never, 'workspace');
        assert.equal(screenshot.ok, true);
        assert.equal(typeof screenshot.data?.base64, 'string');
        assert.equal((screenshot.data?.base64 as string).length > 100, true);

        const drag = await executors.drag({
            id: 'drag', name: 'browser.drag_and_drop', args: { sourceNodeId, destNodeId },
        } as never, deps as never, 'workspace');
        assert.equal(drag.ok, true);
        assert.equal(await page.locator('#Dest').getAttribute('data-dropped'), 'true');
    } finally {
        await browser.close();
    }
});


test('selector mapping keeps the live top-level node when another frame reuses the same id', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.setContent(`
          <button id="same">Top</button>
          <iframe srcdoc="<button id='same'>Frame</button>"></iframe>
          <script>document.querySelector('#same').addEventListener('click', event => event.currentTarget.dataset.clicked = 'true')</script>
        `);
        await page.locator('iframe').contentFrame().locator('#same').waitFor();
        const { click } = await importExecutors();
        const result = await click({ id: 'scope-click', name: 'browser.click', args: { selector: '#same' } } as never, createDeps(page) as never, 'workspace');
        assert.equal(result.ok, true);
        assert.equal(await page.locator('#same').getAttribute('data-clicked'), 'true');
        assert.equal(await page.locator('iframe').contentFrame().locator('#same').getAttribute('data-clicked'), null);
    } finally {
        await browser.close();
    }
});
