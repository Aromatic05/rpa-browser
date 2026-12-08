import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import {captureControlSnapshot, executeAtomicClick, executeAtomicSetChecked, executeSelectOptionOnPage, resolveControlRef} from '@rpa/snapshot/control';

const findControlByDomId = async (page: import('playwright').Page, id: string) => {
    const snapshot = await captureControlSnapshot(page);
    const nodeId = Object.keys(snapshot.observation.nodes).find((candidate) => snapshot.observation.attributes[candidate]?.id === id);
    assert.ok(nodeId, `node ${id} not captured`);
    const refs = snapshot.controls.byNodeId[nodeId] ?? [];
    const control = refs.map((ref) => snapshot.controls.controls[ref]).find((candidate) =>
        candidate && candidate.kind !== 'option' && candidate.kind !== 'popup');
    assert.ok(control, `control ${id} not found`);
    return { snapshot, nodeId, control };
};

test('atomic click passes through snapshot-ignore chrome backed by a closed ShadowRoot', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage({viewport: {width: 800, height: 600}});
        await page.setContent(`
          <button id="Target" style="position:fixed;right:40px;top:100px;width:160px;height:48px">Target</button>
          <script>
            window.__targetClicks = 0;
            document.querySelector('#Target').addEventListener('click', () => { window.__targetClicks += 1; });
            const host = document.createElement('div');
            host.id = 'closed-rpa-chrome';
            host.setAttribute('data-rpa-snapshot-ignore', 'true');
            host.style.position = 'fixed';
            host.style.inset = '0';
            host.style.zIndex = '2147483647';
            host.style.pointerEvents = 'none';
            const root = host.attachShadow({mode: 'closed'});
            const style = document.createElement('style');
            style.textContent = '.panel { position: fixed; inset: 0; pointer-events: auto; }';
            const panel = document.createElement('div');
            panel.className = 'panel';
            root.append(style, panel);
            document.documentElement.append(host);
          </script>
        `);

        assert.equal(
            await page.locator('#Target').evaluate((target) => {
                const box = target.getBoundingClientRect();
                return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.id;
            }),
            'closed-rpa-chrome',
            'closed shadow chrome genuinely blocks the target before the atomic action',
        );
        const target = await findControlByDomId(page, 'Target');
        const result = await executeAtomicClick(page, {nodeId: target.nodeId}, {timeoutMs: 500});

        assert.equal(result.ok, true);
        assert.equal(await page.evaluate(() => (window as Window & {__targetClicks?: number}).__targetClicks), 1);
        assert.equal(
            await page.locator('#Target').evaluate((target) => {
                const box = target.getBoundingClientRect();
                return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.id;
            }),
            'closed-rpa-chrome',
            'product chrome hit testing is restored after the atomic action',
        );
    } finally {
        await browser.close();
    }
});

test('atomic checked-state action is idempotent for standalone checkboxes', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage();
        await page.setContent('<label><input id="Confirm" type="checkbox"> Confirm details</label>');
        const checkbox = await findControlByDomId(page, 'Confirm');
        assert.equal(checkbox.control.capabilities.includes('toggle'), true);

        for (const checked of [true, true, false, false]) {
            const result = await executeAtomicSetChecked(page, {nodeId: checkbox.nodeId}, checked, {timeoutMs: 500});
            assert.equal(result.ok, true);
            assert.equal(await page.locator('#Confirm').isChecked(), checked);
        }
    } finally {
        await browser.close();
    }
});

test('native select, radio and checkbox actions verify state after recapture', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.setContent(`
          <select id="Native"><option value="CaseA">Alpha</option><option value="caseB">Beta</option></select>
          <fieldset id="RadioGroup"><input id="r1" type="radio" name="status" value="A"><input id="r2" type="radio" name="status" value="B"></fieldset>
          <fieldset id="CheckGroup"><input id="c1" type="checkbox" value="X"><input id="c2" type="checkbox" value="Y"></fieldset>
        `);

        const native = await findControlByDomId(page, 'Native');
        const nativeResult = await executeSelectOptionOnPage(page, {
            kind: 'native_select', nodeId: native.nodeId, values: ['caseB'],
        });
        assert.equal(nativeResult.ok, true);
        assert.equal(await page.locator('#Native').inputValue(), 'caseB');

        const radio = await findControlByDomId(page, 'r1');
        const radioResult = await executeSelectOptionOnPage(page, {
            kind: 'radio_group', nodeId: radio.nodeId, values: ['B'],
        });
        assert.equal(radioResult.ok, true);
        assert.equal(await page.locator('#r2').isChecked(), true);
        assert.equal(await page.locator('#r1').isChecked(), false);

        const checkbox = await findControlByDomId(page, 'c1');
        const checkboxResult = await executeSelectOptionOnPage(page, {
            kind: 'checkbox_group', nodeId: checkbox.nodeId, values: ['X', 'Y'],
        });
        assert.equal(checkboxResult.ok, true);
        assert.equal(await page.locator('#c1').isChecked(), true);
        assert.equal(await page.locator('#c2').isChecked(), true);
    } finally {
        await browser.close();
    }
});

test('custom select transitions from partial closed state to complete exact popup ownership', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.setContent(`
          <button id="trigger" role="combobox" aria-controls="popup" aria-expanded="false">Choose</button>
          <script>
            const trigger = document.querySelector('#trigger');
            trigger.addEventListener('click', () => {
              trigger.setAttribute('aria-expanded', 'true');
              if (!document.querySelector('#popup')) {
                const popup = document.createElement('div');
                popup.id = 'popup'; popup.setAttribute('role', 'listbox');
                popup.innerHTML = '<button role="option" data-value="Office">办公用品</button><button role="option" data-value="Travel">差旅</button>';
                popup.addEventListener('click', (event) => {
                  const option = event.target.closest('[role=option]');
                  if (!option) return;
                  for (const node of popup.querySelectorAll('[role=option]')) node.setAttribute('aria-selected', String(node === option));
                  trigger.textContent = option.textContent;
                });
                document.body.appendChild(popup);
              }
            });
          </script>
        `);
        const initial = await findControlByDomId(page, 'trigger');
        assert.equal(initial.control.status, 'partial');
        assert.equal(initial.control.capabilities.includes('select_option'), false);

        const result = await executeSelectOptionOnPage(page, {
            kind: 'custom_select', nodeId: initial.nodeId, values: ['Travel'],
        });
        assert.equal(result.ok, true);
        assert.equal(await page.locator('#trigger').textContent(), '差旅');
        assert.equal(await page.locator('[role=option][data-value=Travel]').getAttribute('aria-selected'), 'true');
    } finally {
        await browser.close();
    }
});

test('multiple custom selects with no exact target return ambiguity and perform no click', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.setContent(`
          <button role="combobox" aria-expanded="false">First</button>
          <button role="combobox" aria-expanded="false">Second</button>
        `);
        const result = await executeSelectOptionOnPage(page, {
            kind: 'custom_select', selector: '[role="combobox"]', values: ['X'],
        });
        assert.equal(result.ok, false);
        assert.equal(result.ok ? undefined : result.code, 'ERR_AMBIGUOUS');
        assert.deepEqual(await page.locator('[role="combobox"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-expanded'))), ['false', 'false']);
    } finally {
        await browser.close();
    }
});


test('disabled options are rejected before action and state remains unchanged', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.setContent(`
          <select id="Native">
            <option value="A" selected>A</option>
            <option value="B" disabled>B</option>
          </select>
        `);
        const initial = await findControlByDomId(page, 'Native');
        const result = await executeSelectOptionOnPage(page, {
            kind: 'native_select', nodeId: initial.nodeId, values: ['B'],
        });
        assert.equal(result.ok, false);
        assert.equal(result.ok ? undefined : result.code, 'ERR_UNRESOLVED');
        assert.equal(await page.locator('#Native').inputValue(), 'A');
    } finally {
        await browser.close();
    }
});

test('custom select verification rejects trigger text without selected option state', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.setContent(`
          <button id="trigger-no-state" role="combobox" aria-controls="popup-no-state" aria-expanded="true">Choose</button>
          <div id="popup-no-state" role="listbox">
            <button role="option" data-value="Travel">差旅</button>
          </div>
          <script>
            const trigger = document.querySelector('#trigger-no-state');
            document.querySelector('#popup-no-state').addEventListener('click', (event) => {
              const option = event.target.closest('[role=option]');
              if (!option) return;
              trigger.textContent = option.textContent;
            });
          </script>
        `);
        const initial = await findControlByDomId(page, 'trigger-no-state');
        assert.equal(initial.control.capabilities.includes('select_option'), true);

        const result = await executeSelectOptionOnPage(page, {
            kind: 'custom_select', nodeId: initial.nodeId, values: ['Travel'],
        });
        assert.equal(result.ok, false);
        assert.equal(result.ok ? undefined : result.code, 'ERR_ASSERTION_FAILED');
        assert.equal(await page.locator('#trigger-no-state').textContent(), '差旅');
        assert.notEqual(await page.locator('[role=option]').getAttribute('aria-selected'), 'true');
    } finally {
        await browser.close();
    }
});

test('checkbox group restores original state when a later option action fails', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.setContent(`
          <fieldset id="transactional-checkboxes">
            <input id="tx-a" type="checkbox" value="A">
            <input id="tx-b" type="checkbox" value="B">
          </fieldset>
          <script>
            document.querySelector('#tx-a').addEventListener('change', () => {
              document.querySelector('#tx-b')?.remove();
            }, { once: true });
          </script>
        `);
        const initial = await findControlByDomId(page, 'tx-a');
        const result = await executeSelectOptionOnPage(page, {
            kind: 'checkbox_group', nodeId: initial.nodeId, values: ['A', 'B'],
        }, { timeoutMs: 300 });

        assert.equal(result.ok, false);
        assert.equal(await page.locator('#tx-a').isChecked(), false);
    } finally {
        await browser.close();
    }
});

test('select_option rejects conflicting node selector and control ref targets', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.setContent(`
          <select id="TargetA"><option value="x">X</option><option value="y">Y</option></select>
          <select id="TargetB"><option value="x">X</option><option value="y">Y</option></select>
        `);
        const a = await findControlByDomId(page, 'TargetA');
        const b = await findControlByDomId(page, 'TargetB');
        const result = await executeSelectOptionOnPage(page, {
            kind: 'native_select',
            nodeId: a.nodeId,
            selector: '#TargetB',
            controlRef: b.control.ref,
            values: ['y'],
        });
        assert.equal(result.ok, false);
        assert.equal(result.ok ? undefined : result.code, 'ERR_BAD_ARGS');
        assert.equal(await page.locator('#TargetA').inputValue(), 'x');
        assert.equal(await page.locator('#TargetB').inputValue(), 'x');
    } finally {
        await browser.close();
    }
});

test('native select supports optgroup and multiple selection without popup ref collision', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.setContent(`
          <select id="Grouped" multiple>
            <optgroup label="Primary">
              <option value="one">One</option>
              <option value="two">Two</option>
            </optgroup>
          </select>
        `);
        const initial = await findControlByDomId(page, 'Grouped');
        assert.equal(initial.control.kind, 'native_select');
        assert.equal(initial.control.status, 'complete');
        assert.equal(initial.control.options.length, 2);
        assert.equal(initial.control.capabilities.includes('select_option'), true);
        assert.equal(Object.values(initial.snapshot.controls.controls).some((control) =>
            control.kind === 'popup' && control.controlNodeId === initial.nodeId), false);
        const result = await executeSelectOptionOnPage(page, {
            kind: 'native_select', nodeId: initial.nodeId, values: ['one', 'two'],
        });
        assert.equal(result.ok, true);
        assert.deepEqual(await page.locator('#Grouped').evaluate((node: HTMLSelectElement) =>
            Array.from(node.selectedOptions).map((option) => option.value)), ['one', 'two']);
    } finally {
        await browser.close();
    }
});

test('control refs remain bound to the same iframe node when sibling frame order changes', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.setContent(`
          <iframe id="before" srcdoc="<button id='other'>Other</button>"></iframe>
          <iframe id="target" srcdoc="<button id='inside'>Target</button>"></iframe>
          <iframe id="after" srcdoc="<button id='later'>Later</button>"></iframe>
        `);
        await page.locator('#target').contentFrame().locator('#inside').waitFor();
        const first = await captureControlSnapshot(page);
        const target = Object.values(first.controls.controls).find((control) =>
            first.observation.attributes[control.controlNodeId ?? '']?.id === 'inside');
        assert.ok(target);
        await page.locator('#before').evaluate((node) => node.remove());
        await page.locator('body').evaluate((body) => body.insertAdjacentHTML('beforeend',
            `<iframe id="replacement" srcdoc="<button id='inside'>Replacement</button>"></iframe>`));
        await page.locator('#replacement').contentFrame().locator('#inside').waitFor();
        const second = await captureControlSnapshot(page);
        const resolution = resolveControlRef(second.controls, target.ref);
        assert.equal(resolution.status, 'resolved');
        if (resolution.status === 'resolved') {
            assert.equal(second.observation.text[resolution.value.controlNodeId ?? ''], 'Target');
        }
    } finally {
        await browser.close();
    }
});

test('select_option preserves canonical validation errors for empty missing wrong-kind and stale targets', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage();
        await page.setContent(`
          <select id="Target"><option value="A">A</option><option value="B">B</option></select>
        `);
        const initial = await findControlByDomId(page, 'Target');

        const empty = await executeSelectOptionOnPage(page, {
            kind: 'native_select', nodeId: initial.nodeId, values: [],
        });
        assert.equal(empty.ok, false);
        assert.equal(empty.ok ? undefined : empty.code, 'ERR_BAD_ARGS');

        const missing = await executeSelectOptionOnPage(page, {
            kind: 'native_select', selector: '#Missing', values: ['B'],
        });
        assert.equal(missing.ok, false);
        assert.equal(missing.ok ? undefined : missing.code, 'ERR_NOT_FOUND');

        const wrongKind = await executeSelectOptionOnPage(page, {
            kind: 'radio_group', nodeId: initial.nodeId, values: ['B'],
        });
        assert.equal(wrongKind.ok, false);
        assert.equal(wrongKind.ok ? undefined : wrongKind.code, 'ERR_BAD_ARGS');

        await page.locator('#Target').evaluate((node) => node.remove());
        const stale = await executeSelectOptionOnPage(page, {
            kind: 'native_select', nodeId: initial.nodeId, values: ['B'],
        });
        assert.equal(stale.ok, false);
        assert.equal(stale.ok ? undefined : stale.code, 'ERR_STALE');
    } finally {
        await browser.close();
    }
});

test('select_option verifies selection when React/Vue remounts the select element on change', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage();
        await page.setContent(`
          <div id="mount">
            <select id="Sort">
              <option value="az" selected>Name (A to Z)</option>
              <option value="za">Name (Z to A)</option>
              <option value="hilo">Price (high to low)</option>
            </select>
          </div>
          <script>
            function bind() {
              const sel = document.getElementById('Sort');
              sel.addEventListener('change', (e) => {
                const chosen = e.target.value;
                const next = document.createElement('select');
                next.id = 'Sort';
                for (const [val, label] of [['az', 'Name (A to Z)'], ['za', 'Name (Z to A)'], ['hilo', 'Price (high to low)']]) {
                  const opt = document.createElement('option');
                  opt.value = val;
                  opt.textContent = label;
                  opt.selected = val === chosen;
                  next.appendChild(opt);
                }
                document.getElementById('mount').replaceChildren(next);
                bind();
              });
            }
            bind();
          </script>
        `);
        const initial = await findControlByDomId(page, 'Sort');
        const result = await executeSelectOptionOnPage(page, {
            kind: 'native_select',
            nodeId: initial.nodeId,
            values: ['hilo'],
        });
        assert.equal(result.ok, true);
        if (result.ok) {
            assert.deepEqual(result.selectedValues, ['hilo']);
            assert.deepEqual(result.selectedLabels, ['Price (high to low)']);
            assert.notEqual(result.controlRef, initial.control.ref);
        }
    } finally {
        await browser.close();
    }
});

test('hidden 0x0 Element Plus switch resolves visible wrapper trigger for click and setChecked', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage();
        await page.setContent(`
          <div id="ElSwitch" class="el-switch" style="display:inline-flex;align-items:center;height:32px;cursor:pointer">
            <input id="ElSwitchInput" class="el-switch__input" type="checkbox" role="switch" aria-checked="false"
              style="width:0;height:0;opacity:0;position:absolute;margin:0">
            <span class="el-switch__core" style="display:inline-block;width:40px;height:20px;background:#dcdfe6;border-radius:10px"></span>
          </div>
          <button id="AntSwitch" type="button" role="switch" aria-checked="false" class="ant-switch"
            style="width:44px;height:22px">Ant Switch</button>
          <div id="HiddenSwitch" class="el-switch" style="display:none">
            <input id="HiddenSwitchInput" class="el-switch__input" type="checkbox" role="switch"
              style="width:0;height:0;opacity:0;position:absolute;margin:0">
            <span class="el-switch__core" style="display:inline-block;width:40px;height:20px"></span>
          </div>
          <div id="DisabledSwitch" class="el-switch is-disabled" style="display:inline-flex;align-items:center;height:32px">
            <input id="DisabledSwitchInput" class="el-switch__input" type="checkbox" role="switch" disabled
              style="width:0;height:0;opacity:0;position:absolute;margin:0">
            <span class="el-switch__core" style="display:inline-block;width:40px;height:20px"></span>
          </div>
          <script>
            const elSwitch = document.getElementById('ElSwitch');
            const elInput = document.getElementById('ElSwitchInput');
            elSwitch.addEventListener('click', () => {
              elInput.checked = !elInput.checked;
              elInput.setAttribute('aria-checked', String(elInput.checked));
            });
            const antSwitch = document.getElementById('AntSwitch');
            antSwitch.addEventListener('click', () => {
              const next = antSwitch.getAttribute('aria-checked') !== 'true';
              antSwitch.setAttribute('aria-checked', String(next));
            });
          </script>
        `);

        const snapshot = await captureControlSnapshot(page);
        assert.equal(snapshot.controls.validation.ok, true, JSON.stringify(snapshot.controls.validation.diagnostics));

        const nodeIdByDomId = (id: string) => {
            const nodeId = Object.keys(snapshot.observation.nodes)
                .find((candidate) => snapshot.observation.attributes[candidate]?.id === id);
            assert.ok(nodeId, `node ${id} not captured`);
            return nodeId;
        };

        const wrapperNodeId = nodeIdByDomId('ElSwitch');
        const inputNodeId = nodeIdByDomId('ElSwitchInput');
        const switchControl = (snapshot.controls.byNodeId[wrapperNodeId] ?? [])
            .map((id) => snapshot.controls.controls[id])
            .find((candidate) => candidate?.controlNodeId === inputNodeId);
        assert.ok(switchControl, 'el-switch control should be indexed under wrapper node');
        assert.equal(switchControl.triggerNodeId, wrapperNodeId);
        assert.equal(switchControl.capabilities.includes('click'), true);
        assert.equal(switchControl.capabilities.includes('toggle'), true);

        const hiddenInputControl = (snapshot.controls.byNodeId[nodeIdByDomId('HiddenSwitchInput')] ?? [])
            .map((id) => snapshot.controls.controls[id])[0];
        assert.deepEqual(hiddenInputControl?.capabilities ?? [], []);

        const disabledInputControl = (snapshot.controls.byNodeId[nodeIdByDomId('DisabledSwitchInput')] ?? [])
            .map((id) => snapshot.controls.controls[id])[0];
        assert.deepEqual(disabledInputControl?.capabilities ?? [], []);

        const clickWrapper = await executeAtomicClick(page, {nodeId: wrapperNodeId}, {timeoutMs: 1000});
        assert.equal(clickWrapper.ok, true, clickWrapper.ok ? undefined : JSON.stringify(clickWrapper));
        assert.equal(await page.locator('#ElSwitchInput').evaluate((el: HTMLInputElement) => el.checked), true);

        const clickHiddenInput = await executeAtomicClick(page, {nodeId: inputNodeId}, {timeoutMs: 1000});
        assert.equal(clickHiddenInput.ok, true, clickHiddenInput.ok ? undefined : JSON.stringify(clickHiddenInput));
        assert.equal(await page.locator('#ElSwitchInput').evaluate((el: HTMLInputElement) => el.checked), false);

        for (const desired of [true, true, false, false]) {
            const setRes = await executeAtomicSetChecked(page, {nodeId: inputNodeId}, desired, {timeoutMs: 1000});
            assert.equal(setRes.ok, true, setRes.ok ? undefined : JSON.stringify(setRes));
            assert.equal(await page.locator('#ElSwitchInput').evaluate((el: HTMLInputElement) => el.checked), desired);
        }

        const antNodeId = nodeIdByDomId('AntSwitch');
        const antControl = (snapshot.controls.byNodeId[antNodeId] ?? [])
            .map((id) => snapshot.controls.controls[id])[0];
        assert.ok(antControl);
        assert.equal(antControl.capabilities.includes('toggle'), true);
        const antOn = await executeAtomicSetChecked(page, {nodeId: antNodeId}, true, {timeoutMs: 1000});
        assert.equal(antOn.ok, true, antOn.ok ? undefined : JSON.stringify(antOn));
        assert.equal(await page.locator('#AntSwitch').getAttribute('aria-checked'), 'true');
    } finally {
        await browser.close();
    }
});

test('hidden 0x0 Element Plus checkbox group supports label click, input click, and select_option', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage();
        await page.setContent(`
          <div id="ElCheckGroup" class="el-checkbox-group" role="group">
            <label id="LabelOnline" class="el-checkbox" style="display:inline-flex;align-items:center;cursor:pointer;padding:4px">
              <span class="el-checkbox__input">
                <input id="InputOnline" class="el-checkbox__original" type="checkbox"
                  style="width:0;height:0;opacity:0;position:absolute;margin:0">
                <span class="el-checkbox__inner" style="display:inline-block;width:14px;height:14px;border:1px solid #dcdfe6"></span>
              </span>
              <span class="el-checkbox__label">Online activities</span>
            </label>
            <label id="LabelPromo" class="el-checkbox" style="display:inline-flex;align-items:center;cursor:pointer;padding:4px">
              <span class="el-checkbox__input">
                <input id="InputPromo" class="el-checkbox__original" type="checkbox"
                  style="width:0;height:0;opacity:0;position:absolute;margin:0">
                <span class="el-checkbox__inner" style="display:inline-block;width:14px;height:14px;border:1px solid #dcdfe6"></span>
              </span>
              <span class="el-checkbox__label">Promotion activities</span>
            </label>
          </div>
        `);

        const snapshot = await captureControlSnapshot(page);
        assert.equal(snapshot.controls.validation.ok, true, JSON.stringify(snapshot.controls.validation.diagnostics));

        const nodeIdByDomId = (id: string) => {
            const nodeId = Object.keys(snapshot.observation.nodes)
                .find((candidate) => snapshot.observation.attributes[candidate]?.id === id);
            assert.ok(nodeId, `node ${id} not captured`);
            return nodeId;
        };

        const groupNodeId = nodeIdByDomId('ElCheckGroup');
        const labelOnlineNodeId = nodeIdByDomId('LabelOnline');
        const inputOnlineNodeId = nodeIdByDomId('InputOnline');

        const groupControl = (snapshot.controls.byNodeId[groupNodeId] ?? [])
            .map((id) => snapshot.controls.controls[id])
            .find((candidate) => candidate?.kind === 'checkbox_group');
        assert.ok(groupControl, 'checkbox_group should exist');
        assert.equal(groupControl.capabilities.includes('select_option'), true);

        const clickLabel = await executeAtomicClick(page, {nodeId: labelOnlineNodeId}, {timeoutMs: 1000});
        assert.equal(clickLabel.ok, true, clickLabel.ok ? undefined : JSON.stringify(clickLabel));
        assert.equal(await page.locator('#InputOnline').evaluate((el: HTMLInputElement) => el.checked), true);

        const clickInput = await executeAtomicClick(page, {nodeId: inputOnlineNodeId}, {timeoutMs: 1000});
        assert.equal(clickInput.ok, true, clickInput.ok ? undefined : JSON.stringify(clickInput));
        assert.equal(await page.locator('#InputOnline').evaluate((el: HTMLInputElement) => el.checked), false);

        const selectRes = await executeSelectOptionOnPage(page, {
            kind: 'checkbox_group',
            nodeId: labelOnlineNodeId,
            values: ['Online activities', 'Promotion activities'],
        }, {timeoutMs: 1000});
        assert.equal(selectRes.ok, true, selectRes.ok ? undefined : JSON.stringify(selectRes));
        assert.equal(await page.locator('#InputOnline').evaluate((el: HTMLInputElement) => el.checked), true);
        assert.equal(await page.locator('#InputPromo').evaluate((el: HTMLInputElement) => el.checked), true);

        const deselectOne = await executeSelectOptionOnPage(page, {
            kind: 'checkbox_group',
            nodeId: groupNodeId,
            values: ['Promotion activities'],
        }, {timeoutMs: 1000});
        assert.equal(deselectOne.ok, true, deselectOne.ok ? undefined : JSON.stringify(deselectOne));
        assert.equal(await page.locator('#InputOnline').evaluate((el: HTMLInputElement) => el.checked), false);
        assert.equal(await page.locator('#InputPromo').evaluate((el: HTMLInputElement) => el.checked), true);
    } finally {
        await browser.close();
    }
});

test('hidden 0x0 Element Plus radio group supports label click and select_option', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage();
        await page.setContent(`
          <div id="ElRadioGroup" class="el-radio-group" role="radiogroup">
            <label id="LabelSponsor" class="el-radio" style="display:inline-flex;align-items:center;cursor:pointer;padding:4px">
              <span class="el-radio__input">
                <input id="InputSponsor" class="el-radio__original" type="radio" name="res" value="Sponsor"
                  style="width:0;height:0;opacity:0;position:absolute;margin:0">
                <span class="el-radio__inner" style="display:inline-block;width:14px;height:14px;border:1px solid #dcdfe6;border-radius:50%"></span>
              </span>
              <span class="el-radio__label">Sponsor</span>
            </label>
            <label id="LabelVenue" class="el-radio" style="display:inline-flex;align-items:center;cursor:pointer;padding:4px">
              <span class="el-radio__input">
                <input id="InputVenue" class="el-radio__original" type="radio" name="res" value="Venue"
                  style="width:0;height:0;opacity:0;position:absolute;margin:0">
                <span class="el-radio__inner" style="display:inline-block;width:14px;height:14px;border:1px solid #dcdfe6;border-radius:50%"></span>
              </span>
              <span class="el-radio__label">Venue</span>
            </label>
          </div>
        `);

        const snapshot = await captureControlSnapshot(page);
        assert.equal(snapshot.controls.validation.ok, true, JSON.stringify(snapshot.controls.validation.diagnostics));

        const nodeIdByDomId = (id: string) => {
            const nodeId = Object.keys(snapshot.observation.nodes)
                .find((candidate) => snapshot.observation.attributes[candidate]?.id === id);
            assert.ok(nodeId, `node ${id} not captured`);
            return nodeId;
        };

        const groupNodeId = nodeIdByDomId('ElRadioGroup');
        const labelVenueNodeId = nodeIdByDomId('LabelVenue');

        const groupControl = (snapshot.controls.byNodeId[groupNodeId] ?? [])
            .map((id) => snapshot.controls.controls[id])
            .find((candidate) => candidate?.kind === 'radio_group');
        assert.ok(groupControl, 'radio_group should exist');
        assert.equal(groupControl.capabilities.includes('select_option'), true);

        const clickLabel = await executeAtomicClick(page, {nodeId: labelVenueNodeId}, {timeoutMs: 1000});
        assert.equal(clickLabel.ok, true, clickLabel.ok ? undefined : JSON.stringify(clickLabel));
        assert.equal(await page.locator('#InputVenue').evaluate((el: HTMLInputElement) => el.checked), true);
        assert.equal(await page.locator('#InputSponsor').evaluate((el: HTMLInputElement) => el.checked), false);

        const selectSponsor = await executeSelectOptionOnPage(page, {
            kind: 'radio_group',
            nodeId: groupNodeId,
            values: ['Sponsor'],
        }, {timeoutMs: 1000});
        assert.equal(selectSponsor.ok, true, selectSponsor.ok ? undefined : JSON.stringify(selectSponsor));
        assert.equal(await page.locator('#InputSponsor').evaluate((el: HTMLInputElement) => el.checked), true);
        assert.equal(await page.locator('#InputVenue').evaluate((el: HTMLInputElement) => el.checked), false);
    } finally {
        await browser.close();
    }
});

test('select_option uses verifySelector fallback when remounted select has duplicate option sets', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage();
        await page.setContent(`
          <div id="mount-a">
            <select id="SortA">
              <option value="az" selected>A to Z</option>
              <option value="za">Z to A</option>
            </select>
          </div>
          <div id="mount-b">
            <select id="SortB">
              <option value="az" selected>A to Z</option>
              <option value="za">Z to A</option>
            </select>
          </div>
          <script>
            function bind() {
              const sel = document.getElementById('SortA');
              sel.addEventListener('change', (e) => {
                const chosen = e.target.value;
                const next = document.createElement('select');
                next.id = 'SortA';
                for (const [val, label] of [['az', 'A to Z'], ['za', 'Z to A']]) {
                  const opt = document.createElement('option');
                  opt.value = val;
                  opt.textContent = label;
                  opt.selected = val === chosen;
                  next.appendChild(opt);
                }
                document.getElementById('mount-a').replaceChildren(next);
                bind();
              });
            }
            bind();
          </script>
        `);
        const initial = await findControlByDomId(page, 'SortA');
        const result = await executeSelectOptionOnPage(page, {
            kind: 'native_select',
            nodeId: initial.nodeId,
            values: ['za'],
        }, {
            verifySelector: '#SortA',
        });
        assert.equal(result.ok, true, result.ok ? undefined : JSON.stringify(result));
        if (result.ok) {
            assert.deepEqual(result.selectedValues, ['za']);
        }
    } finally {
        await browser.close();
    }
});

test('Element Plus opacity:0 z-index:-1 radio input redirects click to visible label.el-radio wrapper', async () => {
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage();
        await page.setContent(`
          <style>
            .el-radio { display: inline-flex; align-items: center; position: relative; cursor: pointer; padding: 6px 10px; }
            .el-radio__input { position: relative; display: inline-flex; width: 16px; height: 16px; }
            .el-radio__original { opacity: 0; position: absolute; inset: 0; width: 16px; height: 16px; z-index: -1; margin: 0; }
            .el-radio__inner { position: relative; z-index: 1; display: inline-block; width: 16px; height: 16px; border: 1px solid #999; border-radius: 50%; background: #fff; }
          </style>
          <div class="el-radio-group" role="radiogroup" aria-label="Resources">
            <label class="el-radio" id="OverlayRadioSponsor">
              <span class="el-radio__input">
                <input class="el-radio__original" id="OverlayInputSponsor" type="radio" name="overlay-res" value="Sponsor">
                <span class="el-radio__inner"></span>
              </span>
              <span class="el-radio__label">Sponsor</span>
            </label>
            <label class="el-radio" id="OverlayRadioVenue">
              <span class="el-radio__input">
                <input class="el-radio__original" id="OverlayInputVenue" type="radio" name="overlay-res" value="Venue">
                <span class="el-radio__inner"></span>
              </span>
              <span class="el-radio__label">Venue</span>
            </label>
          </div>
        `);
        const snapshot = await captureControlSnapshot(page);
        assert.equal(snapshot.controls.validation.ok, true, JSON.stringify(snapshot.controls.validation.diagnostics));
        const inputVenue = Object.keys(snapshot.observation.nodes).find(
            (id) => snapshot.observation.attributes[id]?.id === 'OverlayInputVenue',
        );
        assert.ok(inputVenue, 'expected OverlayInputVenue nodeId');
        const clickResult = await executeAtomicClick(page, {nodeId: inputVenue}, {timeoutMs: 2000});
        assert.equal(clickResult.ok, true, clickResult.ok ? undefined : JSON.stringify(clickResult));
        assert.equal(await page.locator('#OverlayInputVenue').evaluate((el: HTMLInputElement) => el.checked), true);
    } finally {
        await browser.close();
    }
});
