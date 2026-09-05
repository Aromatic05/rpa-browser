import assert from 'node:assert/strict';
import test from 'node:test';
import {
    BrowserActionToolRenderer,
    BrowserInspectionToolRenderer,
    BrowserNavigationToolRenderer,
    DebugToolRenderer,
    GenericToolRenderer,
    ProgramToolRenderer,
    workbenchToolRenderers,
} from '../components/toolRenderers.js';

test('tool renderer registry dispatches tool families to distinct renderer classes', () => {
    assert.ok(workbenchToolRenderers.forTool('browser.goto') instanceof BrowserNavigationToolRenderer);
    assert.ok(workbenchToolRenderers.forTool('browser.snapshot') instanceof BrowserInspectionToolRenderer);
    assert.ok(workbenchToolRenderers.forTool('browser.fill') instanceof BrowserActionToolRenderer);
    assert.ok(workbenchToolRenderers.forTool('debug.scope') instanceof DebugToolRenderer);
    assert.ok(workbenchToolRenderers.forTool('agent.execute_program') instanceof ProgramToolRenderer);
    assert.ok(workbenchToolRenderers.forTool('custom.tool') instanceof GenericToolRenderer);
});
