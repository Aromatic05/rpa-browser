import {Type} from '@earendil-works/pi-ai';
import type {AgentTool} from '@earendil-works/pi-agent-core';
import {createReactAgentRunner} from '../../execution/react_runner';
import {PROGRAM_DSL_AUTHORING_GUIDE} from '../../execution/program/authoring';
import {createKnowledgeTools, type KnowledgeSeamDeps} from '../../execution/knowledge';
import type {AgentModelRuntime} from '../../model/runtime';
import type {AgentConversationStore} from '../../conversation';

export const BUILD_UPDATE_SOURCE_TOOL = 'workbench.build.update_source';

export const BUILD_AUTHORING_SYSTEM_PROMPT = [
    'You author Automation DSL source only.',
    'The supplied current source is the complete current draft; inspect it before proposing changes.',
    `Use ${BUILD_UPDATE_SOURCE_TOOL} to submit a complete replacement source and a concise semantic change summary.`,
    'The tool validates the candidate and reports diagnostics. Repair rejected candidates with another tool call.',
    'You may use the supplied read-only browser observation and workspace knowledge tools to understand the current page and reusable symbols.',
    'Never call or request a browser mutation. Do not execute, save, or persist the Automation. Do not reveal private reasoning.',
    'Prefer inspected Page Knowledge and Procedure symbols over inventing business tags or duplicating reusable procedures.',
    PROGRAM_DSL_AUTHORING_GUIDE,
].join('\n');

export type BuildSourceDiagnostic = Readonly<{
    code: string;
    message: string;
}>;

export type BuildSourceValidation = Readonly<{
    valid: boolean;
    diagnostics: readonly BuildSourceDiagnostic[];
}>;

export type BuildAuthoringRequest = Readonly<{
    currentSource: string;
    instruction: string;
    provider: string;
    model: string;
    conversationId?: string;
    conversationTurnId?: string;
    programName?: string;
    signal?: AbortSignal;
}>;

export type BuildAuthoringResult = Readonly<{
    source: string;
    semanticChangeSummary: string;
}>;

export type BuildAuthoringService = Readonly<{
    author: (request: BuildAuthoringRequest) => Promise<BuildAuthoringResult>;
}>;

export type BuildAuthoringServiceOptions = Readonly<{
    modelRuntime?: AgentModelRuntime;
    conversationStore?: AgentConversationStore;
    validateSource: (source: string, programName?: string) => BuildSourceValidation | Promise<BuildSourceValidation>;
    readTools?: readonly AgentTool[];
    knowledge?: KnowledgeSeamDeps;
}>;

type UpdateSourceInput = {
    source: string;
    semanticChangeSummary: string;
};

type AcceptedCandidate = Readonly<{
    source: string;
    semanticChangeSummary: string;
}>;

export class BuildAuthoringError extends Error {
    readonly code: 'ERR_BUILD_BAD_ARGS' | 'ERR_BUILD_SOURCE_NOT_PROPOSED';

    constructor(code: BuildAuthoringError['code'], message: string) {
        super(message);
        this.code = code;
    }
}

const toolResult = (details: unknown) => ({
    content: [{type: 'text' as const, text: JSON.stringify(details)}],
    details,
});

const promptFor = (request: BuildAuthoringRequest): string => [
    ...(request.programName ? ['Automation:', request.programName, ''] : []),
    'User instruction:',
    request.instruction,
    '',
    'Current Automation DSL source:',
    request.currentSource,
].join('\n');

const requireNonBlank = (value: string, field: string): void => {
    if (!value.trim()) {
        throw new BuildAuthoringError('ERR_BUILD_BAD_ARGS', `${field} must not be blank`);
    }
};

export const createBuildAuthoringService = (
    options: BuildAuthoringServiceOptions,
): BuildAuthoringService => ({
    author: async (request) => {
        if (typeof request.currentSource !== 'string') {
            throw new BuildAuthoringError('ERR_BUILD_BAD_ARGS', 'currentSource must be a string');
        }
        if (typeof request.instruction !== 'string') {
            throw new BuildAuthoringError('ERR_BUILD_BAD_ARGS', 'instruction must be a string');
        }
        requireNonBlank(request.instruction, 'instruction');
        requireNonBlank(request.provider, 'provider');
        requireNonBlank(request.model, 'model');

        const accepted: {candidate?: AcceptedCandidate} = {};
        const updateSource: AgentTool = {
            name: BUILD_UPDATE_SOURCE_TOOL,
            label: BUILD_UPDATE_SOURCE_TOOL,
            description: 'Submit the complete replacement Automation DSL source with a concise user-facing semantic summary. This validates only; it never saves, executes, or changes browser state.',
            parameters: Type.Object({
                source: Type.String(),
                semanticChangeSummary: Type.String({minLength: 1}),
            }, {additionalProperties: false}),
            execute: async (_toolCallId, params) => {
                const input = params as UpdateSourceInput;
                if (!input.semanticChangeSummary.trim()) {
                    return toolResult({
                        accepted: false,
                        diagnostics: [{
                            code: 'ERR_BUILD_SUMMARY_REQUIRED',
                            message: 'semanticChangeSummary must not be blank',
                        }],
                    });
                }
                const validation = await options.validateSource(input.source, request.programName);
                const diagnostics = structuredClone(validation.diagnostics);
                if (!validation.valid) {
                    return toolResult({accepted: false, diagnostics});
                }
                accepted.candidate = Object.freeze({
                    source: input.source,
                    semanticChangeSummary: input.semanticChangeSummary.trim(),
                });
                return toolResult({accepted: true});
            },
        };
        const readTools = options.readTools ?? [];
        const knowledgeTools = options.knowledge ? createKnowledgeTools(options.knowledge) : [];
        const runner = createReactAgentRunner({
            tools: [...readTools, ...knowledgeTools, updateSource],
            modelRuntime: options.modelRuntime,
            conversationStore: options.conversationStore,
            classifyToolCall: (toolName) => toolName === BUILD_UPDATE_SOURCE_TOOL ? 'control' : 'read',
            signal: request.signal,
        });
        await runner.run({
            prompt: promptFor(request),
            provider: request.provider,
            model: request.model,
            ...(request.conversationId === undefined ? {} : {conversationId: request.conversationId}),
            ...(request.conversationTurnId === undefined ? {} : {conversationTurnId: request.conversationTurnId}),
            systemPrompt: BUILD_AUTHORING_SYSTEM_PROMPT,
        });
        if (accepted.candidate === undefined) {
            throw new BuildAuthoringError(
                'ERR_BUILD_SOURCE_NOT_PROPOSED',
                'the model did not submit a valid source candidate',
            );
        }
        return structuredClone(accepted.candidate);
    },
});
