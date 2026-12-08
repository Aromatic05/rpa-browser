import {contentText, type ToolResultMessage} from '@earendil-works/pi-ai';
import type {
    AgentEvent,
    AgentOptions,
    AgentTool,
    BeforeToolCallContext,
    PrepareNextTurnContext,
} from '@earendil-works/pi-agent-core';
import {REACT_BASELINE_SYSTEM_PROMPT} from '../../agent/loop/react';
import {continuePiAgentAfterOutputLimit, createPiAgentSession, type PiAgentSession} from '../../agent/loop/pi_session';
import type {AgentConversationStore} from '../../agent/conversation';
import {getDefaultAgentModelRuntime, type AgentModelRuntime} from '../../agent/model/runtime';
import {throwIfAgentModelRequestFailed} from '../../agent/model/failure';
import {classifyAgentToolCall, type AgentToolClassification} from '../../agent/tools/policy';
import {createAgentTraceCollector} from '../../agent/trace/collector';
import type {AgentTraceSnapshot, AgentWorldRevision} from '../../agent/trace/contracts';
import {
    createGovernanceController,
    SAFE_UNATTENDED_POLICY,
    type EffectObservation,
    type GovernanceApprovalRequest,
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
import type {AgentRunControl, AgentRunGovernanceOutcome, AgentRunRequest, AgentRunResult} from '../runtime/types';
import {emitVisibleAgentActivity} from '../runtime/activity';
import {createAgentPauseBoundary} from '../runtime/pause_boundary';
import {materializeAgentUserInput} from '../runtime/attachments';

export type CreateReactAgentRunnerDeps = {
    tools: AgentTool[];
    modelRuntime?: AgentModelRuntime;
    conversationStore?: AgentConversationStore;
    classifyToolCall?: (name: string, args: unknown) => AgentToolClassification;
    readWorldRevision?: () => AgentWorldRevision | null | Promise<AgentWorldRevision | null>;
    prepareNextTurnWithContext?: AgentOptions['prepareNextTurnWithContext'];
    governance?: ReactRunnerGovernanceOptions;
    contextBudget?: RunnerContextBudget;
    signal?: AbortSignal;
};

export type ReactRunnerGovernanceOptions = {
    controller?: GovernanceController;
    policy?: GovernancePolicy;
    observeIrreversible?: (toolName: string, args: unknown) => EffectObservation | null;
    onBeforeTool?: (toolName: string, args: unknown) => void;
};

export type GovernedRunOutcome = AgentRunGovernanceOutcome;

export type GovernedAgentRunResult = AgentRunResult & {
    governance?: GovernedRunOutcome;
};

export type GovernedAgentRunner = {
    run: (request: AgentRunRequest, control?: AgentRunControl) => Promise<GovernedAgentRunResult>;
};

const lastAssistantText = (messages: readonly unknown[]): string => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
        const message = messages[index] as {role?: string; content?: unknown};
        if (message.role !== 'assistant' || !message.content) {continue;}
        return contentText(message.content as Parameters<typeof contentText>[0]);
    }
    return '';
};

const evaluateTrace = (
    controller: GovernanceController,
    trace: AgentTraceSnapshot,
    now: number,
) => controller.recordTrace(trace, now);

export const createReactAgentRunner = (deps: CreateReactAgentRunnerDeps): GovernedAgentRunner => ({
    run: async (request, runControl) => {
        const userInput = materializeAgentUserInput(request);
        const modelBinding = (deps.modelRuntime ?? getDefaultAgentModelRuntime()).resolve(request.provider, request.model);
        if (!modelBinding) {throw new Error(`model not found: ${request.provider}/${request.model}`);}
        const controller = deps.governance?.controller
            ?? createGovernanceController(deps.governance?.policy ?? SAFE_UNATTENDED_POLICY, Date.now());
        const accountant = createAgentContextAccountant(deps.contextBudget);
        const conversation = request.conversationId && deps.conversationStore
            ? await deps.conversationStore.open(request.conversationId)
            : undefined;
        const priorMessages = conversation?.sessionManager.buildSessionContext().messages ?? [];
        if (conversation && request.conversationTurnId) {
            conversation.beginTurn(request.conversationTurnId);
        }
        const trace = createAgentTraceCollector({
            classifyToolCall: deps.classifyToolCall ?? classifyAgentToolCall,
            readWorldRevision: deps.readWorldRevision,
            context: () => accountant.account(),
            onActivity: runControl?.onActivity,
        });
        const outcome: {stopReason?: GovernanceStopReason; pendingApproval?: GovernanceApprovalRequest} = {};
        const sessionRef: {current: PiAgentSession | null} = {current: null};
        let batchToolResults: ToolResultMessage[] = [];
        let pausedByUser = false;

        const pauseRequested = (): boolean => runControl?.pauseRequested?.() === true;
        const pauseBoundary = createAgentPauseBoundary({
            tools: deps.tools,
            pauseRequested,
            onPause: () => {pausedByUser = true;},
            abortActiveRun: () => {void sessionRef.current?.abort();},
        });

        const stop = (reason: GovernanceStopReason): void => {
            if (outcome.stopReason === undefined && outcome.pendingApproval === undefined) {
                outcome.stopReason = reason;
            }
            void sessionRef.current?.abort();
        };

        const awaitApproval = (request_: GovernanceApprovalRequest): void => {
            if (outcome.stopReason === undefined && outcome.pendingApproval === undefined) {
                outcome.pendingApproval = request_;
            }
            void sessionRef.current?.abort();
        };

        const onEvent = async (event: AgentEvent): Promise<void> => {
            if (event.type === 'turn_start') {batchToolResults = [];}
            if (pauseBoundary.suppressTraceEvent(event)) {return;}
            emitVisibleAgentActivity(event, runControl);
            await trace.handle(event);
            if (
                event.type === 'turn_end'
                || event.type === 'tool_execution_start'
                || event.type === 'tool_execution_end'
            ) {
                const decision = evaluateTrace(controller, trace.snapshot(), Date.now());
                if (decision.kind === 'stop') {stop(decision.reason);}
            }
        };

        const beforeToolCall: NonNullable<AgentOptions['beforeToolCall']> = async (
            context: BeforeToolCallContext,
        ) => {
            if (pauseBoundary.interceptBeforeTool(context.toolCall.id)) {return undefined;}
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
        }) => {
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

        const systemPrompt = request.systemPrompt ?? REACT_BASELINE_SYSTEM_PROMPT;
        const initialSize = measureProviderVisibleContext(
            systemPrompt,
            [...priorMessages, userInput.message],
            deps.tools,
        );
        if (initialSize.chars > accountant.budget.maxChars) {
            throw new AgentContextBudgetExceededError(initialSize, accountant.budget.maxChars, 0);
        }

        const session = await createPiAgentSession({
            binding: modelBinding,
            ...(conversation ? {conversation} : {}),
            tools: pauseBoundary.tools,
            systemPrompt,
            onEvent,
            prepareNextTurnWithContext: prepareNextTurn,
            beforeToolCall,
            afterToolCall,
            signal: runControl?.signal ?? deps.signal,
        });
        sessionRef.current = session;
        runControl?.bindLiveControl?.({
            steer: async (text) => {await session.steer(text);},
            followUp: async (text) => {await session.followUp(text);},
            abort: async () => {await session.abort();},
        });
        const semanticControlledStopActive = (): boolean => outcome.stopReason !== undefined
            || outcome.pendingApproval !== undefined
            || pausedByUser;
        const controlledStopActive = (): boolean => semanticControlledStopActive()
            || runControl?.signal?.aborted === true
            || deps.signal?.aborted === true;
        const recoverOutputLimit = async (): Promise<void> => {
            await continuePiAgentAfterOutputLimit(session, {
                canContinue: () => !controlledStopActive(),
            });
        };
        const projectResult = (): GovernedAgentRunResult => {
            if (conversation) {
                if (request.conversationTurnId) {conversation.completeTurn(request.conversationTurnId);}
                else {conversation.syncHead();}
            }
            const controlledStop = semanticControlledStopActive();
            throwIfAgentModelRequestFailed({
                messages: session.messages,
                stateErrorMessage: session.state.errorMessage,
                controlledStop,
                recordOutcome: modelBinding.recordOutcome,
            });
            return {
                provider: request.provider,
                model: request.model,
                text: lastAssistantText(session.messages),
                trace: trace.snapshot(),
                ...(outcome.stopReason !== undefined || outcome.pendingApproval !== undefined
                    ? {governance: {...outcome}}
                    : {}),
                ...(pausedByUser
                    ? {
                        pausedByUser: true,
                        continuation: {
                            resume: async () => {
                                pausedByUser = false;
                                await session.sendCustomMessage({
                                    customType: 'rpa-browser.resume',
                                    content: 'Continue the interrupted task from the current retained execution state.',
                                    display: false,
                                    details: {kind: 'resume'},
                                }, {triggerTurn: true});
                                await recoverOutputLimit();
                                return projectResult();
                            },
                        },
                    }
                    : {}),
            };
        };
        await session.prompt(userInput.text, userInput.images.length > 0 ? {images: [...userInput.images]} : undefined);
        await recoverOutputLimit();
        const overflow = accountant.overflow();
        if (overflow) {
            throw new AgentContextBudgetExceededError(
                {chars: overflow.chars, bytes: overflow.bytes},
                overflow.limitChars,
                overflow.turn,
            );
        }
        return projectResult();
    },
});