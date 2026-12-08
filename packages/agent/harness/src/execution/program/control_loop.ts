import type {
    AgentEvent,
    AgentMessage,
    AgentOptions,
    AgentTool,
    BeforeToolCallContext,
    PrepareNextTurnContext,
} from '@earendil-works/pi-agent-core';
import {contentText, type ToolResultMessage} from '@earendil-works/pi-ai';
import {continuePiAgentAfterOutputLimit, createPiAgentSession, type PiAgentSession} from '../../agent/loop/pi_session';
import type {AgentConversation, AgentConversationStore} from '../../agent/conversation';
import type {ModelRequestedInteraction} from '../../agent/interaction';
import type {AgentModelBinding, AgentModelRuntime} from '../../agent/model/runtime';
import {getDefaultAgentModelRuntime} from '../../agent/model/runtime';
import {throwIfAgentModelRequestFailed} from '../../agent/model/failure';
import type {AgentToolClassification} from '../../agent/tools/policy';
import {createAgentTraceCollector} from '../../agent/trace/collector';
import {
    createGovernanceController,
    SAFE_UNATTENDED_POLICY,
    type EffectObservation,
    type GovernanceController,
    type GovernancePolicy,
    type GovernanceStopReason,
} from '../../agent/governance';
import {
    AgentContextBudgetExceededError,
    createAgentContextAccountant,
    type RunnerContextBudget,
} from '../../agent/tools/context/budget';
import {compactHistoricalBrowserSnapshots} from '../../agent/tools/context/compact';
import {measureProviderVisibleContext} from '../../agent/tools/context/measure';
import {emitVisibleAgentActivity} from '../runtime/activity';
import {createAgentPauseBoundary} from '../runtime/pause_boundary';
import {materializeAgentUserInput} from '../runtime/attachments';
import type {GovernedAgentRunResult} from '../react/runner';
import type {AgentControlInput, AgentRunControl, AgentRunRequest} from '../runtime/types';
import type {AgentWorldRevision} from '../../agent/trace/contracts';
import {REQUEST_INTERACTION_TOOL, tryValidateInteractionRequest} from './interaction_tool';
import {ACTIVE_PROGRAM_CONTROL_PROMPT} from './prompts';

export type ProgramControlLoopRunResult = GovernedAgentRunResult & {
    executionMode: 'program';
};

const lastAssistantText = (messages: readonly unknown[]): string => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
        const message = messages[index] as {role?: string; content?: unknown};
        if (message.role !== 'assistant' || !message.content) {continue;}
        return contentText(message.content as Parameters<typeof contentText>[0]);
    }
    return '';
};

const controlMessageFromInput = (input: AgentControlInput): Extract<AgentMessage, {role: 'user'}> => {
    let text: string;
    switch (input.kind) {
        case 'deny': {
            const alternative = input.requestedAlternative
                ? ` The user requested the alternative: "${input.requestedAlternative}".`
                : '';
            text = [
                `The user denied the pending effect "${input.effectName}".`,
                `Reason: ${input.reason}.`,
                `Choose a compliant alternative, ask for the missing information, or conclude that the task cannot be completed.`,
                `The denied effect MUST NOT be executed.${alternative}`,
            ].join(' ');
            break;
        }
        case 'clarification-answer': {
            text = [
                `The user answered the clarification "${input.question}" with:`,
                JSON.stringify(input.answer),
                'Continue the same task using this bounded answer.',
            ].join(' ');
            break;
        }
        case 'recovery-choice': {
            text = [
                `The user chose recovery option "${input.optionLabel}" (${input.optionId}).`,
                'Execute exactly that option against the retained run, then continue the task.',
            ].join(' ');
            break;
        }
        case 'takeover-return': {
            text = [
                'The user returned control after manual/teach/annotate guidance.',
                ...(input.savedReference ? [`A saved asset reference is available: ${input.savedReference}.`] : []),
                'Force a fresh World observation, refresh applicable semantic bindings, and replan from the current state.',
                'Do NOT replay effects assumed under the pre-guidance World revision.',
            ].join(' ');
            break;
        }
        case 'interaction-timeout': {
            text = [
                `The pending ${input.interactionKind} interaction expired without a resolution.`,
                `Reason: ${input.reason}.`,
                'Re-ask, choose an explicitly safe fallback, or fail with a clear user-facing explanation.',
                'Never execute an expired irreversible effect without a fresh approval.',
            ].join(' ');
            break;
        }
    }
    return {
        role: 'user' as const,
        content: [{type: 'text', text}],
        timestamp: Date.now(),
    };
};

export type RetainedControlLoop = {
    run: (request: AgentRunRequest) => Promise<ProgramControlLoopRunResult>;
    attach: (request: AgentRunRequest) => void;
    resume: () => Promise<ProgramControlLoopRunResult>;
    control: (input: AgentControlInput) => Promise<ProgramControlLoopRunResult>;
};

type RetainedControlLoopDeps = {
    tools: AgentTool[];
    modelRuntime?: AgentModelRuntime;
    conversationStore?: AgentConversationStore;
    classifyToolCall: (name: string, args: unknown) => AgentToolClassification;
    readWorldRevision: () => AgentWorldRevision | null | Promise<AgentWorldRevision | null>;
    prepareNextTurnWithContext?: AgentOptions['prepareNextTurnWithContext'];
    governance?: {
        controller?: GovernanceController;
        policy?: GovernancePolicy;
        observeIrreversible?: (toolName: string, args: unknown) => EffectObservation | null;
        onBeforeTool?: (toolName: string, args: unknown) => void;
    };
    contextBudget?: RunnerContextBudget;
    signal?: AbortSignal;
    runControl?: AgentRunControl;
};

/**
 * Narrow retained Agent-control continuation seam.
 *
 * The program-first runner drives the same react agent session across the
 * initial run and any later typed control re-entry (denial, clarification
 * answer, recovery choice, takeover return, interaction timeout). The react
 * session, execution object/journal, trace, governance controller and context
 * accountant are retained: a control input re-prompts the SAME agent instead of
 * starting a second runner invocation or a second task.
 */
export const createRetainedControlLoop = (deps: RetainedControlLoopDeps): RetainedControlLoop => {
    let session: PiAgentSession | null = null;
    let recordModelOutcome: AgentModelBinding['recordOutcome'];
    let activeRequest: AgentRunRequest | null = null;
    let conversation: AgentConversation | undefined;
    const controller: GovernanceController = deps.governance?.controller
        ?? createGovernanceController(deps.governance?.policy ?? SAFE_UNATTENDED_POLICY, Date.now());
    const accountant = createAgentContextAccountant(deps.contextBudget);
    const trace = createAgentTraceCollector({
        classifyToolCall: deps.classifyToolCall,
        readWorldRevision: deps.readWorldRevision,
        context: () => accountant.account(),
        onActivity: deps.runControl?.onActivity,
    });
    const outcome: {
        stopReason?: GovernanceStopReason;
        pendingApproval?: {effectSequence: number; toolName: string};
        requestedInteraction?: ModelRequestedInteraction;
        pausedByUser?: boolean;
    } = {};
    const sessionRef: {current: PiAgentSession | null} = {current: null};
    let batchToolResults: ToolResultMessage[] = [];

    const resetOutcome = (): void => {
        outcome.stopReason = undefined;
        outcome.pendingApproval = undefined;
        outcome.requestedInteraction = undefined;
        outcome.pausedByUser = undefined;
    };

    const pauseRequested = (): boolean => deps.runControl?.pauseRequested?.() === true;
    const pauseBoundary = createAgentPauseBoundary({
        tools: deps.tools,
        pauseRequested,
        onPause: () => {outcome.pausedByUser = true;},
        abortActiveRun: () => {void sessionRef.current?.abort();},
    });

    const stop = (reason: GovernanceStopReason): void => {
        if (outcome.stopReason === undefined && outcome.pendingApproval === undefined) {
            outcome.stopReason = reason;
        }
        void sessionRef.current?.abort();
    };

    const awaitApproval = (request: {effectSequence: number; toolName: string}): void => {
        if (outcome.stopReason === undefined && outcome.pendingApproval === undefined) {
            outcome.pendingApproval = request;
        }
        void sessionRef.current?.abort();
    };

    const onEvent = async (event: AgentEvent): Promise<void> => {
        if (event.type === 'turn_start') {batchToolResults = [];}
        if (pauseBoundary.suppressTraceEvent(event)) {return;}
        emitVisibleAgentActivity(event, deps.runControl);
        await trace.handle(event);
        if (
            event.type === 'turn_end'
            || event.type === 'tool_execution_start'
            || event.type === 'tool_execution_end'
        ) {
            const decision = controller.recordTrace(trace.snapshot(), Date.now());
            if (decision.kind === 'stop') {stop(decision.reason);}
        }
    };

    const beforeToolCall: NonNullable<AgentOptions['beforeToolCall']> = async (
        context: BeforeToolCallContext,
    ) => {
        if (pauseBoundary.interceptBeforeTool(context.toolCall.id)) {return undefined;}
        if (context.toolCall.name === REQUEST_INTERACTION_TOOL) {
            const requested = tryValidateInteractionRequest(context.args);
            if (!requested.ok) {
                return {block: true, reason: `invalid interaction request: ${requested.error}`};
            }
            outcome.requestedInteraction = requested.payload;
            void sessionRef.current?.abort();
            return {block: true, reason: 'interaction requested; the task pauses for the user'};
        }
        deps.governance?.onBeforeTool?.(context.toolCall.name, context.args);
        const effect = deps.governance?.observeIrreversible?.(context.toolCall.name, context.args);
        if (effect?.declaredIrreversible) {
            const decision = controller.checkIrreversible(effect, Date.now());
            if (decision.kind === 'stop') {
                stop(decision.reason);
                return {block: true, reason: `governance: ${decision.reason}`};
            }
            if (decision.kind === 'await-approval') {
                awaitApproval(decision.request);
                return {block: true, reason: 'governance: irreversible effect awaits human approval'};
            }
        }
        const decision = controller.evaluate(Date.now());
        if (decision.kind === 'stop') {
            stop(decision.reason);
            return {block: true, reason: `governance: ${decision.reason}`};
        }
        const current = accountant.checkBeforeTool(
            context.context.systemPrompt,
            context.context.messages,
            context.context.tools ?? [],
            batchToolResults,
        );
        if (accountant.overflow()) {
            void sessionRef.current?.abort();
            return {
                block: true,
                reason: `agent context budget exceeded: ${current.chars} chars / ${current.bytes} bytes exceeds limit ${accountant.budget.maxChars} chars`,
            };
        }
        return undefined;
    };

    const afterToolCall: NonNullable<AgentOptions['afterToolCall']> = async ({
        toolCall,
        result,
        isError,
    }: Parameters<NonNullable<AgentOptions['afterToolCall']>>[0]) => {
        batchToolResults.push({
            role: 'toolResult',
            toolCallId: toolCall.id,
            toolName: toolCall.name,
            content: result.content,
            details: result.details as unknown,
            isError,
            timestamp: Date.now(),
        });
        return pauseBoundary.terminateAfterTool(toolCall.id) ? {terminate: true} : undefined;
    };

    const prepareNextTurn: NonNullable<AgentOptions['prepareNextTurnWithContext']> = async (
        context: PrepareNextTurnContext,
    ) => {
        const next = deps.prepareNextTurnWithContext
            ? await deps.prepareNextTurnWithContext(context)
            : undefined;
        const effective = next?.context ?? context.context;
        const compactedMessages = compactHistoricalBrowserSnapshots(effective.messages);
        accountant.recordTurn(effective.systemPrompt, compactedMessages, effective.tools ?? []);
        const overflow = accountant.overflow();
        if (overflow) {
            throw new AgentContextBudgetExceededError(
                {chars: overflow.chars, bytes: overflow.bytes},
                overflow.limitChars,
                overflow.turn,
            );
        }
        return {...next, context: {...effective, messages: compactedMessages}};
    };

    const ensureSession = async (request: AgentRunRequest, initialMessage: AgentMessage): Promise<PiAgentSession> => {
        if (session) {return session;}
        const modelBinding = (deps.modelRuntime ?? getDefaultAgentModelRuntime()).resolve(request.provider, request.model);
        if (!modelBinding) {
            throw Object.assign(
                new Error(`model not found: ${request.provider}/${request.model}`),
                {code: 'ERR_AGENT_MODEL_UNAVAILABLE'},
            );
        }
        recordModelOutcome = modelBinding.recordOutcome;
        conversation = request.conversationId && deps.conversationStore
            ? await deps.conversationStore.open(request.conversationId)
            : undefined;
        const priorMessages = conversation?.sessionManager.buildSessionContext().messages ?? [];
        if (conversation && request.conversationTurnId) {
            conversation.beginTurn(request.conversationTurnId);
        }
        const systemPrompt = request.systemPrompt ?? ACTIVE_PROGRAM_CONTROL_PROMPT;
        const initialSize = measureProviderVisibleContext(
            systemPrompt,
            [...priorMessages, initialMessage],
            deps.tools,
        );
        if (initialSize.chars > accountant.budget.maxChars) {
            throw new AgentContextBudgetExceededError(initialSize, accountant.budget.maxChars, 0);
        }
        session = await createPiAgentSession({
            binding: modelBinding,
            ...(conversation ? {conversation} : {}),
            tools: pauseBoundary.tools,
            systemPrompt,
            onEvent,
            prepareNextTurnWithContext: prepareNextTurn,
            beforeToolCall,
            afterToolCall,
            signal: deps.runControl?.signal ?? deps.signal,
        });
        sessionRef.current = session;
        deps.runControl?.bindLiveControl?.({
            steer: async (text) => {await session!.steer(text);},
            followUp: async (text) => {await session!.followUp(text);},
            abort: async () => {await session!.abort();},
        });
        return session;
    };

    const semanticControlledStopActive = (): boolean => outcome.stopReason !== undefined
        || outcome.pendingApproval !== undefined
        || outcome.requestedInteraction !== undefined
        || outcome.pausedByUser === true;
    const controlledStopActive = (): boolean => semanticControlledStopActive()
        || deps.runControl?.signal?.aborted === true
        || deps.signal?.aborted === true;

    const recoverOutputLimit = async (reactSession: PiAgentSession): Promise<void> => {
        await continuePiAgentAfterOutputLimit(reactSession, {
            canContinue: () => !controlledStopActive(),
        });
    };

    const settleRun = (request: AgentRunRequest): ProgramControlLoopRunResult => {
        if (conversation) {
            if (request.conversationTurnId) {conversation.completeTurn(request.conversationTurnId);}
            else {conversation.syncHead();}
        }
        const controlledStop = semanticControlledStopActive();
        throwIfAgentModelRequestFailed({
            messages: session?.messages ?? [],
            stateErrorMessage: session?.state.errorMessage,
            controlledStop,
            recordOutcome: recordModelOutcome,
        });
        const base: ProgramControlLoopRunResult = {
            provider: request.provider,
            model: request.model,
            text: lastAssistantText(session?.messages ?? []),
            trace: trace.snapshot(),
            executionMode: 'program',
        };
        const signals: {
            governance?: {stopReason?: GovernanceStopReason; pendingApproval?: {effectSequence: number; toolName: string}};
            requestedInteraction?: ModelRequestedInteraction;
            pausedByUser?: boolean;
        } = {};
        if (outcome.stopReason !== undefined || outcome.pendingApproval !== undefined) {
            signals.governance = {stopReason: outcome.stopReason, pendingApproval: outcome.pendingApproval};
        }
        if (outcome.requestedInteraction !== undefined) {
            signals.requestedInteraction = outcome.requestedInteraction;
        }
        if (outcome.pausedByUser === true) {
            signals.pausedByUser = true;
        }
        return {...base, ...signals};
    };

    return {
        run: async (request) => {
            resetOutcome();
            const userInput = materializeAgentUserInput(request);
            const reactSession = await ensureSession(request, userInput.message);
            activeRequest = request;
            await reactSession.prompt(userInput.text, userInput.images.length > 0 ? {images: [...userInput.images]} : undefined);
            await recoverOutputLimit(reactSession);
            const overflow = accountant.overflow();
            if (overflow) {
                throw new AgentContextBudgetExceededError(
                    {chars: overflow.chars, bytes: overflow.bytes},
                    overflow.limitChars,
                    overflow.turn,
                );
            }
            return settleRun(request);
        },
        attach: (request) => {
            if (activeRequest) {throw new Error('retained agent control loop is already attached to a task');}
            activeRequest = request;
        },
        resume: async () => {
            if (!activeRequest || !session) {
                throw new Error('retained agent control continuation is not running a task');
            }
            resetOutcome();
            await session.sendCustomMessage({
                customType: 'rpa-browser.resume',
                content: 'Continue the interrupted task from the current retained execution state.',
                display: false,
                details: {kind: 'resume'},
            }, {triggerTurn: true});
            await recoverOutputLimit(session);
            return settleRun(activeRequest);
        },
        control: async (input) => {
            if (!activeRequest) {
                throw new Error('retained agent control continuation is not running a task');
            }
            resetOutcome();
            const message = controlMessageFromInput(input);
            const reactSession = await ensureSession(activeRequest, message);
            await reactSession.prompt(contentText(message.content));
            await recoverOutputLimit(reactSession);
            const overflow = accountant.overflow();
            if (overflow) {
                throw new AgentContextBudgetExceededError(
                    {chars: overflow.chars, bytes: overflow.bytes},
                    overflow.limitChars,
                    overflow.turn,
                );
            }
            return settleRun(activeRequest);
        },
    };
};
