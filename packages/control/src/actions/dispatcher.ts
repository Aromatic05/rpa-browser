import {
    classifyActionRoute,
    parseActionEnvelope,
    toFailedAction,
    unsupportedActionFailure,
    type Action,
} from '@rpa/shared/action';
import {routeControlAction, routeWorkspaceAction, type ActionGatewayDeps} from './gateway';
import type {WorkspaceRegistry} from '../workspace/registry';

export type ActionDispatcherOptions = {
    registry: WorkspaceRegistry;
    emit?: (action: Action) => void;
};

export type ActionDispatcher = {dispatch(action: Action): Promise<Action>};

export const createActionDispatcher = (options: ActionDispatcherOptions): ActionDispatcher => ({
    async dispatch(action) {
        try {
            const parsed = parseActionEnvelope(action);
            const route = classifyActionRoute(parsed);
            const deps: ActionGatewayDeps = {registry: options.registry, emit: options.emit};
            if (route === 'control') {return await routeControlAction(deps, parsed);}
            if (route === 'workspace') {return await routeWorkspaceAction(deps, parsed);}
            return unsupportedActionFailure(parsed);
        } catch (error) {
            return toFailedAction(action, error);
        }
    },
});
