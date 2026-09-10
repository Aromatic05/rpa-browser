import {ActionError, ERROR_CODES} from '@rpa/shared/action';
import type {WorkspaceActivity} from '@rpa/shared/activity';
import type {Workspace} from './contracts';

const startsWithAny = (actionType: string, prefixes: readonly string[]): boolean =>
    prefixes.some((prefix) => actionType.startsWith(prefix));

const TAB_LIFECYCLE_PREFIX = 'tab.';

const actionOwnedByActivity = (activity: WorkspaceActivity, actionType: string): boolean => {
    // Tab lifecycle/control remains part of the currently owned Browser World.
    // The browser/runner may emit these while any high-level Activity is active.
    if (actionType.startsWith(TAB_LIFECYCLE_PREFIX)) {return true;}

    switch (activity.kind) {
        case 'agent':
            if (actionType.startsWith('agent.')) {return true;}
            if (activity.humanControl === 'teach') {
                return startsWithAny(actionType, ['record.', 'checkpoint.record.']);
            }
            if (activity.humanControl === 'annotate') {
                return actionType.startsWith('entity_rules.annotator.');
            }
            return false;
        case 'run':
            return actionType.startsWith('task.run.');
        case 'recording':
            return actionType.startsWith('record.');
        case 'replay':
            return actionType.startsWith('play.');
        case 'annotate':
            return actionType.startsWith('entity_rules.annotator.');
        case 'teach':
            return activity.teachKind === 'demonstration'
                ? actionType.startsWith('record.')
                : actionType.startsWith('checkpoint.record.');
    }
};

export const assertWorkspaceActivityAllowsAction = (
    workspace: Workspace,
    actionType: string,
): void => {
    const activity = workspace.activity.read().activity;
    if (!activity || actionOwnedByActivity(activity, actionType)) {return;}
    throw new ActionError(
        ERROR_CODES.ERR_BAD_STATE,
        `${actionType} blocked by workspace Activity ${activity.kind}:${activity.activityId} (phase=${activity.phase})`,
    );
};
