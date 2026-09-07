import type {AgentTool} from '@earendil-works/pi-agent-core';
import type {createReactAgentRunner, GovernedAgentRunResult} from '../react_runner';
import type {AgentConversationStore} from '../../conversation';
import type {AgentModelRuntime} from '../../model/runtime';
import {classifyAgentToolCall} from '../../tools/policy';
import {classifyPausedDslDebugToolCall} from '../../debug/execution/tool_policy';
import {compactDebuggerSystemPromptForPause} from '../../debug/execution/agent_surface';
import {mergeAgentTraceSnapshots} from '../../trace/merge';
import type {AgentWorldRevision} from '../../trace/contracts';
import {
    createGovernanceController,
    SAFE_UNATTENDED_POLICY,
    type EffectObservation,
    type GovernanceController,
    type GovernancePolicy,
} from '../../governance';
import {createRecoveryBudgetStore} from '../../debug/recovery/budget';
import {recoveryBudgetKey} from '../../debug/recovery/key';
import type {
    RecoveryBudgetAction,
    RecoveryBudgetLimits,
    RecoveryContext,
} from '../../debug/recovery/contracts';
import type {AgentProgramExecutor, AgentProgramExecutionStart} from './contracts';
import {createProgramExecutionTool, EXECUTE_PROGRAM_TOOL, type ProgramExecutionToolController} from './tool';
import type {AgentProgramSaver} from './persistence';
import {createProgramSaveTool, SAVE_PROGRAM_TOOL} from './save_tool';
import type {AgentProgramLibrary} from './library';
import {createProgramLibraryTools, LIST_PROGRAMS_TOOL, LOAD_PROGRAM_TOOL} from './library_tools';
import {PROGRAM_DSL_AUTHORING_GUIDE} from './authoring';
import {createKnowledgeTools, KNOWLEDGE_CATALOG_TOOL, KNOWLEDGE_INSPECT_TOOL} from '../knowledge';
import type {KnowledgeSeamDeps} from '../knowledge';
import {createAgentBrowserActionObserver} from './browser_action_activity';
import type {
    AgentRunControl,
    AgentRunContinuation,
    AgentRunRequest,
} from '../types';
import {createRetainedControlLoop, type RetainedControlLoop} from './control_loop';
import {REQUEST_INTERACTION_TOOL, requestInteractionTool} from './interaction_tool';
import {
    ACTIVE_PROGRAM_CONTROL_PROMPT,
    PROGRAM_FIRST_SYSTEM_PROMPT,
    TERMINAL_PROGRAM_PROMPT,
} from './prompts';

export type CreateProgramFirstAgentRunnerOptions = {
    readTools: AgentTool[];
    planningControlTools?: AgentTool[];
    executeProgram: AgentProgramExecutor;
    programLibrary?: AgentProgramLibrary;
    saveProgram?: AgentProgramSaver;
    knowledge?: KnowledgeSeamDeps;
    modelRuntime?: AgentModelRuntime;
    conversationStore?: AgentConversationStore;
    readWorldRevision?: () => AgentWorldRevision | null | Promise<AgentWorldRevision | null>;
    governancePolicy?: GovernancePolicy;
    governanceController?: GovernanceController;
    recoveryBudgetLimits?: RecoveryBudgetLimits;
    signal?: AbortSignal;
};

export type ProgramFirstAgentRunner = {
    run: (request: AgentRunRequest, control?: AgentRunControl) => Promise<ProgramFirstAgentRunResult>;
    restore: (request: AgentRunRequest, start: AgentProgramExecutionStart) => Promise<ProgramFirstAgentRunResult>;
};

export type ProgramFirstAgentRunResult = GovernedAgentRunResult & {
    executionMode: 'program';
};

const requestSystemPrompt = (request: AgentRunRequest): string => [
    PROGRAM_FIRST_SYSTEM_PROMPT,
    request.systemPrompt,
].filter((value): value is string => Boolean(value)).join('\n\n');

const controlSystemPrompt = (
    execution: ProgramExecutionToolController,
    request: AgentRunRequest,
    recovery: () => RecoveryContext,
): string => {
    const pause = execution.readPause();
    if (!pause) {return ACTIVE_PROGRAM_CONTROL_PROMPT;}
    return [
        ACTIVE_PROGRAM_CONTROL_PROMPT,
        request.systemPrompt,
        compactDebuggerSystemPromptForPause(pause, recovery()),
    ].filter((value): value is string => Boolean(value)).join('\n\n');
};


const classifyProgramToolCall = (name: string, args: unknown) => {
    if (name === EXECUTE_PROGRAM_TOOL || name === SAVE_PROGRAM_TOOL || name === REQUEST_INTERACTION_TOOL) {return 'control' as const;}
    if (name === LIST_PROGRAMS_TOOL || name === LOAD_PROGRAM_TOOL || name === KNOWLEDGE_CATALOG_TOOL || name === KNOWLEDGE_INSPECT_TOOL) {return 'read' as const;}
    if (name.startsWith('debug.')) {return classifyPausedDslDebugToolCall(name);}
    if (name === 'browser.switch_tab') {return 'control' as const;}
    return classifyAgentToolCall(name, args);
};

const readProgramWorldRevision = async (
    execution: ProgramExecutionToolController,
    fallback?: CreateProgramFirstAgentRunnerOptions['readWorldRevision'],
): Promise<AgentWorldRevision | null> => {
    const debugRevision = execution.readWorldRevision();
    if (debugRevision) {return debugRevision;}
    return fallback ? await fallback() : null;
};

const retainedContinuation = (
    execution: ProgramExecutionToolController,
    request: AgentRunRequest,
): AgentRunContinuation => ({
    // Export lazily at Session settle time so the image always describes the
    // current pause. SessionManager owns the durable-storage failure boundary;
    // swallowing exporter errors here would create a healthy-looking live pause
    // with no restart image and no diagnostic.
    exportImage: () => execution.exportContinuationImage(),
    resume: async () => {
        const outcome = await execution.continuePaused();
        const base = {
            provider: request.provider,
            model: request.model,
            text: '',
            trace: mergeAgentTraceSnapshots([]),
            executionMode: 'program' as const,
            programs: execution.readAttempts(),
        };
        if (outcome.status === 'completed') {
            return {...base, text: JSON.stringify(outcome.output)};
        }
        if (outcome.status === 'failed') {
            return {...base, text: outcome.failure.message};
        }
        if (outcome.status === 'aborted') {
            return {...base, text: 'program execution was aborted'};
        }
        if (outcome.status === 'conflict') {
            throw Object.assign(
                new Error('retained program continuation conflicted with the pinned world'),
                {code: 'ERR_AGENT_PROGRAM_CONFLICT'},
            );
        }
        return withContinuation(base, execution, request);
    },
});

const withContinuation = (
    base: ProgramFirstAgentRunResult,
    execution: ProgramExecutionToolController,
    request: AgentRunRequest,
): ProgramFirstAgentRunResult => {
    const pause = execution.readPause();
    if (!pause || pause.reason === 'failure') {return base;}
    return {...base, continuation: retainedContinuation(execution, request)};
};


const recoveryActionForTool = (name: string): RecoveryBudgetAction | null => {
    if (name === 'debug.rollback') {return 'rollback';}
    if (name === 'debug.patch_program' || name === 'debug.patch_statement') {return 'repair';}
    if (name === 'debug.rewind') {return 'retry';}
    return null;
};

const prepareProgramContext = (
    execution: ProgramExecutionToolController,
    planningTools: readonly AgentTool[],
    terminalTools: readonly AgentTool[],
    knowledgeTools: readonly AgentTool[],
    request: AgentRunRequest,
    recovery: () => RecoveryContext,
) => ({context}: Parameters<NonNullable<Parameters<typeof createReactAgentRunner>[0]['prepareNextTurnWithContext']>>[0]) => {
    const debugTools = execution.readDebugTools();
    if (debugTools) {
        return {
            context: {
                ...context,
                tools: [...debugTools, ...knowledgeTools, requestInteractionTool],
                systemPrompt: controlSystemPrompt(execution, request, recovery),
            },
        };
    }
    if (execution.canStartProgram()) {
        return {context};
    }
    if (execution.hasStartedProgram()) {
        return {
            context: {
                ...context,
                tools: [...terminalTools, requestInteractionTool],
                systemPrompt: [TERMINAL_PROGRAM_PROMPT, request.systemPrompt]
                    .filter((value): value is string => Boolean(value))
                    .join('\n\n'),
            },
        };
    }
    return {context};
};

export const createProgramFirstAgentRunner = (
    options: CreateProgramFirstAgentRunnerOptions,
): ProgramFirstAgentRunner => {
    const run = async (
        request: AgentRunRequest,
        restoredStart?: AgentProgramExecutionStart,
        runControl?: AgentRunControl,
    ): Promise<ProgramFirstAgentRunResult> => {
        const governance = options.governanceController
            ?? createGovernanceController(options.governancePolicy ?? SAFE_UNATTENDED_POLICY, Date.now());
        const budgetStore = createRecoveryBudgetStore(options.recoveryBudgetLimits);

        const observedExecutor = options.executeProgram as typeof options.executeProgram & Readonly<{
            executeObserved?: (
                program: Parameters<typeof options.executeProgram>[0],
                observer: ReturnType<typeof createAgentBrowserActionObserver>,
            ) => ReturnType<typeof options.executeProgram>;
        }>;
        const executeProgram = runControl?.onActivity && observedExecutor.executeObserved
            ? (program: Parameters<typeof options.executeProgram>[0]) => observedExecutor.executeObserved!(
                program,
                createAgentBrowserActionObserver(runControl.onActivity),
            )
            : options.executeProgram;
        const execution = createProgramExecutionTool({
            execute: executeProgram,
            ...(restoredStart ? {seed: restoredStart} : {}),
            ...((options.executeProgram as typeof options.executeProgram & {exportContinuation?: (start: AgentProgramExecutionStart) => unknown}).exportContinuation
                ? {exportContinuation: (options.executeProgram as typeof options.executeProgram & {exportContinuation: (start: AgentProgramExecutionStart) => unknown}).exportContinuation}
                : {}),
        });
        const save = options.saveProgram
            ? createProgramSaveTool({execution, save: options.saveProgram})
            : null;
        const libraryTools = options.programLibrary
            ? createProgramLibraryTools(options.programLibrary)
            : [];
        const knowledgeTools = options.knowledge
            ? createKnowledgeTools(options.knowledge)
            : [];
        const planningControls = options.planningControlTools ?? [];
        const planningTools = [
            ...options.readTools,
            ...planningControls,
            ...libraryTools,
            ...knowledgeTools,
            execution.tool,
            ...(save ? [save.tool] : []),
            requestInteractionTool,
        ];
        const terminalTools = [...options.readTools, ...planningControls, ...libraryTools, ...knowledgeTools, ...(save ? [save.tool] : []), requestInteractionTool];

        const recoveryContext = (): RecoveryContext => ({
            budget: budgetStore,
            effects: execution.readEffects(),
        });

        const observeIrreversible = (toolName: string): EffectObservation | null => {
            const pause = execution.readPause();
            if (!pause || (pause.reason !== 'barrier' && pause.reason !== 'effect')) {return null;}
            if (pause.effect.semantics.reversibility !== 'irreversible') {return null;}
            if (toolName !== 'debug.cross_barrier' && toolName !== 'debug.step' && toolName !== 'debug.continue') {return null;}
            return {
                sequence: (pause.rollbackAnchor?.effectSequence ?? 0) + 1,
                toolName: pause.effect.stepName,
                declaredIrreversible: true,
            };
        };

        const onBeforeTool = (toolName: string): void => {
            const pause = execution.readPause();
            if (pause?.reason !== 'failure') {return;}
            const action = recoveryActionForTool(toolName);
            if (!action) {return;}
            const key = recoveryBudgetKey(pause, action);
            if (key) {budgetStore.record(key, action);}
        };

        const reactGovernance = {
            controller: governance,
            observeIrreversible,
            onBeforeTool,
        };

        const composeResult = (loop: RetainedControlLoop) => (result: ProgramFirstAgentRunResult): ProgramFirstAgentRunResult => {
            const base = {
                ...result,
                executionMode: 'program' as const,
                programs: execution.readAttempts(),
                ...(save && save.readSaved().length > 0 ? {savedPrograms: save.readSaved()} : {}),
            };
            if (result.pausedByUser) {
                return {
                    ...base,
                    continuation: {
                        resume: async () => composeResult(loop)(await loop.resume()),
                    },
                };
            }
            const resumed = withContinuation(base, execution, request);
            const pause = execution.readPause();
            if (!pause && !result.requestedInteraction) {return resumed;}
            return {
                ...resumed,
                control: {
                    control: async (input) => composeResult(loop)(await loop.control(input)),
                },
            };
        };

        if (restoredStart) {
            const debugTools = execution.readDebugTools();
            if (!debugTools) {throw new Error('restored program has no debugger tools');}
            const loop = createRetainedControlLoop({
                tools: [...debugTools, requestInteractionTool],
                modelRuntime: options.modelRuntime,
                conversationStore: options.conversationStore,
                classifyToolCall: classifyProgramToolCall,
                readWorldRevision: () => readProgramWorldRevision(execution, options.readWorldRevision),
                prepareNextTurnWithContext: prepareProgramContext(execution, planningTools, terminalTools, knowledgeTools, request, recoveryContext),
                governance: reactGovernance,
                signal: options.signal,
                runControl,
            });
            loop.attach(request);
            return composeResult(loop)({
                provider: request.provider,
                model: request.model,
                text: '',
                trace: mergeAgentTraceSnapshots([]),
                executionMode: 'program',
            });
        }
        if (request.source) {
            const first = await execution.start({
                source: request.source,
                input: structuredClone(request.input ?? {}),
            });
            if (first.status !== 'paused') {
                return {
                    provider: request.provider,
                    model: request.model,
                    text: first.text ?? first.error?.message ?? first.status,
                    trace: mergeAgentTraceSnapshots([]),
                    executionMode: 'program',
                    programs: execution.readAttempts(),
                };
            }
            const debugTools = execution.readDebugTools();
            if (!debugTools) {throw new Error('program paused without debugger tools');}
            const loop = createRetainedControlLoop({
                tools: [...debugTools, requestInteractionTool],
                modelRuntime: options.modelRuntime,
                conversationStore: options.conversationStore,
                classifyToolCall: classifyProgramToolCall,
                readWorldRevision: () => readProgramWorldRevision(execution, options.readWorldRevision),
                prepareNextTurnWithContext: prepareProgramContext(
                    execution,
                    planningTools,
                    terminalTools,
                    knowledgeTools,
                    request,
                    recoveryContext,
                ),
                governance: reactGovernance,
                signal: options.signal,
                runControl,
            });
            const result = await loop.run({
                ...request,
                systemPrompt: controlSystemPrompt(execution, request, recoveryContext),
            });
            return composeResult(loop)(result);
        }

        const loop = createRetainedControlLoop({
            tools: planningTools,
            modelRuntime: options.modelRuntime,
            conversationStore: options.conversationStore,
            readWorldRevision: () => readProgramWorldRevision(execution, options.readWorldRevision),
            classifyToolCall: classifyProgramToolCall,
            prepareNextTurnWithContext: prepareProgramContext(
                execution,
                planningTools,
                terminalTools,
                knowledgeTools,
                request,
                recoveryContext,
            ),
            governance: reactGovernance,
            signal: options.signal,
            runControl,
        });
        const result = await loop.run({
            ...request,
            systemPrompt: requestSystemPrompt(request),
        });
        return composeResult(loop)(result);
    };
    return {
        run: (request, control) => run(request, undefined, control),
        restore: (request, start) => run(request, start),
    };
};
