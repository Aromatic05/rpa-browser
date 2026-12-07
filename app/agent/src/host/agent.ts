import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import type {AgentModelRuntime} from '@rpa/harness/model';
import {createAgentModelSettings, type AgentModelSettings} from '@rpa/harness/model';
import {createGovernancePolicy, type GovernancePolicy} from '@rpa/harness/governance';
import {createWorkspaceAgentFactory} from '@rpa/service/binding';
import type {WorkspaceAgentFactory} from '@rpa/workspace/runtime';
import type {AgentServiceSecurityOptions} from '@rpa/service/security';
import {createBearerAuthenticator, CAPABILITIES, createRedactionPolicy} from '@rpa/shared/security';
import type {CredentialResolver, SecretValue} from '@rpa/shared/security';
import type {Principal} from '@rpa/shared/security';
import type {RunnerConfig} from '@rpa/shared/config';
import {configuredDataRoot, parseSecretRef, runnerConfigSourcePath} from '@rpa/shared/config';
import {
    createSecretRefResolver,
    credentialResolverFromSecretRefResolver,
    envOf,
    nodeFileSystem,
} from '@rpa/shared/security';
import type {SecretFileSystem} from '@rpa/shared/security';

const AGENT_PRINCIPAL: Principal = Object.freeze({
    id: 'rpa-agent',
    kind: 'service',
    scopes: ['agent.run'],
});

const stabilizeModelDnsOrder = (): void => {
    // Node's default `verbatim` order can select a dual-stack provider's AAAA
    // address even when that path accepts TCP but stalls during TLS. Prefer A
    // records for the Agent process unless the operator already chose another
    // explicit DNS result order. IPv6-only hosts remain resolvable.
    if (dns.getDefaultResultOrder() === 'verbatim') {
        dns.setDefaultResultOrder('ipv4first');
    }
};

export type WorkspaceAgentCompositionOptions = Readonly<{
    env?: Record<string, string | undefined>;
    fs?: SecretFileSystem;
    baseDir?: string;
    requirePrivateFileMode?: boolean;
}>;

export type WorkspaceAgentAuthDescription = Readonly<{
    enabled: boolean;
    tokenRef: string;
    description: string;
}>;

export type WorkspaceAgentComposition = Readonly<{
    agentFactory: WorkspaceAgentFactory;
    modelRuntime: AgentModelRuntime | undefined;
    modelSettings: AgentModelSettings;
    governance: GovernancePolicy;
    credentialResolver: CredentialResolver;
    auth: WorkspaceAgentAuthDescription;
    dataDir: string;
    interaction: 'interactive' | 'headless';
    describe: () => Readonly<Record<string, unknown>>;
}>;

const assertConfigurationComplete = (provider: string, model: string, baseUrl: string): void => {
    if (provider.length > 0 || model.length > 0 || baseUrl.length > 0) {
        if (provider.length === 0 || model.length === 0 || baseUrl.length === 0) {
            throw new Error(
                `agent.model defaults must be configured together (all or none), got ` +
                    `provider=${JSON.stringify(provider)}, model=${JSON.stringify(model)}, baseUrl=${JSON.stringify(baseUrl)}`,
            );
        }
    }
};

export const composeWorkspaceAgentDependencies = async (
    config: RunnerConfig,
    options: WorkspaceAgentCompositionOptions = {},
): Promise<WorkspaceAgentComposition> => {
    stabilizeModelDnsOrder();
    const env = options.env ?? process.env;
    const dataRoot = configuredDataRoot(env);
    const baseDir = path.resolve(options.baseDir ?? dataRoot ?? process.cwd());
    if (!options.fs && dataRoot !== undefined && options.baseDir === undefined) {
        fs.mkdirSync(baseDir, {recursive: true});
    }

    const secretResolver = createSecretRefResolver({
        env: envOf(env),
        fs: options.fs ?? nodeFileSystem(),
        baseDir,
        requirePrivateFileMode: options.requirePrivateFileMode ?? true,
    });
    const credentialResolver = credentialResolverFromSecretRefResolver(secretResolver);

    const modelDefaults = config.agent.model;
    assertConfigurationComplete(modelDefaults.provider, modelDefaults.model, modelDefaults.baseUrl);
    const modelSettings = await createAgentModelSettings({
        initial: modelDefaults,
        secretResolver,
        baseDir,
        ...(runnerConfigSourcePath(config) ? {configPath: runnerConfigSourcePath(config)} : {}),
    });
    const modelRuntime = modelSettings.runtime;

    const governance = createGovernancePolicy({...config.agent.governance});
    const dataDir = path.resolve(baseDir, config.agent.sessions.storageRoot);
    const reportRoot = path.join(dataDir, 'reports');

    const authEnabled = config.agent.auth.enabled;
    const tokenRefString = config.agent.auth.tokenRef;
    let security: AgentServiceSecurityOptions | undefined;
    let authDescription: string;
    if (authEnabled) {
        const tokenRef = parseSecretRef(tokenRefString);
        const resolved = await secretResolver.resolve(tokenRef);
        const token: SecretValue = resolved.value;
        security = {
            authenticator: createBearerAuthenticator({
                verify: async (candidate: string) => (candidate === token ? AGENT_PRINCIPAL : null),
            }),
            redactionPolicy: createRedactionPolicy({secrets: [token]}),
            capabilities: {run: CAPABILITIES.AGENT_RUN},
        };
        authDescription = `agent service auth enabled (${secretResolver.describe(tokenRef)})`;
    } else {
        authDescription = 'agent service auth disabled (legacy unsecured mode)';
    }

    const agentFactory = createWorkspaceAgentFactory({
        modelRuntime,
        productModelSettings: modelSettings,
        governancePolicy: governance,
        credentialResolver,
        dataDir,
        security,
        service: {...config.agent.service},
        retention: {...config.agent.sessions.retention},
        interaction: config.agent.interaction,
    });

    const describe = (): Readonly<Record<string, unknown>> => ({
        dataRoot: baseDir,
        configPath: runnerConfigSourcePath(config),
        model: {...modelDefaults},
        governance: {...governance},
        service: {
            ...config.agent.service,
            port: config.agent.service.port === 0 ? 'auto' : config.agent.service.port,
        },
        sessions: {
            storageRoot: config.agent.sessions.storageRoot,
            retention: {...config.agent.sessions.retention},
        },
        reports: {
            root: reportRoot,
            retention: {...config.agent.sessions.retention},
            coStoredWithSessions: true,
        },
        auth: {enabled: authEnabled, tokenRef: tokenRefString, description: authDescription},
        interaction: config.agent.interaction,
        dataDir,
    });

    return {
        agentFactory,
        modelRuntime,
        modelSettings,
        governance,
        credentialResolver,
        auth: {
            enabled: authEnabled,
            tokenRef: tokenRefString,
            description: authDescription,
        },
        dataDir,
        interaction: config.agent.interaction,
        describe,
    };
};