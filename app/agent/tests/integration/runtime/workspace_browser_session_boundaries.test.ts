import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';

const agentRoot = path.resolve(import.meta.dirname, '../../..');
const repositoryRoot = path.resolve(agentRoot, '../..');
const readAgent = (relativePath: string) => fs.readFileSync(path.join(agentRoot, relativePath), 'utf8');
const readRepository = (relativePath: string) => fs.readFileSync(path.join(repositoryRoot, relativePath), 'utf8');

test('workspace aggregate owns executor and app host composes the browser session', () => {
    const workspaceContractSrc = readRepository('packages/agent/workspace/src/aggregate/contracts.ts');
    const registrySrc = readRepository('packages/agent/control/src/workspace/registry.ts');
    const factorySrc = readAgent('src/host/workspace_factory.ts');
    const indexSrc = readAgent('src/entrypoints/agent.ts');

    assert.match(workspaceContractSrc, /executor:\s*WorkspaceExecutor/);
    assert.match(workspaceContractSrc, /browser:\s*WorkspaceBrowserSession/);
    assert.match(factorySrc, /createWorkspaceBrowserSession/);
    assert.match(factorySrc, /createWorkspace\(/);
    assert.equal(registrySrc.includes('@rpa/executor'), false, 'control registry must not reach through workspace into executor');
    assert.equal(registrySrc.includes('createWorkspaceBrowserSession'), false);
    assert.equal(indexSrc.includes('await contextManager.getContext()'), false);
    assert.equal(indexSrc.includes('startActionServer'), false);
});

test('control forwards global and tab activation through the workspace-owned browser', () => {
    const gatewaySrc = readRepository('packages/agent/control/src/actions/gateway.ts');
    const controlSrc = readRepository('packages/agent/control/src/workspace/control.ts');

    assert.match(gatewaySrc, /action\.type === 'tab\.setActive'[\s\S]*workspace\.browser\.emit\(action\)/);
    assert.match(controlSrc, /case 'workspace\.setActive'[\s\S]*target\.browser\.emit\(action\)/);
});

test('extension session uses profile websocket config without bootstrap reset', () => {
    const wsServerSrc = readRepository('packages/core/shared/src/action/server.ts');
    const cmdRouterSrc = readRepository('app/extension/src/background/cmd_router.ts');
    const lifeSrc = readRepository('app/extension/src/background/life.ts');

    assert.equal(wsServerSrc.includes('17333'), false);
    assert.equal(cmdRouterSrc.includes('WORKFLOW_RESET_DEFAULT'), false);
    assert.equal(cmdRouterSrc.includes('WORKSPACE_LIST'), false);
    assert.equal(lifeSrc.includes('resolveWorkspaceName'), false);
    assert.match(lifeSrc, /sessionWorkspaceName/);
});
