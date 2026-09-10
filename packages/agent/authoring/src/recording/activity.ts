import {ActionError, ERROR_CODES} from '@rpa/shared/action';
import type {WorkspaceActivity, WorkspaceActivityCoordinator, WorkspaceActivityPhase} from '@rpa/shared/activity';

export type RecordingActivityKind = 'demonstration' | 'procedure' | 'recovery';

export type RecordingActivityLease = Readonly<{
    activity: WorkspaceActivity;
    acquired: boolean;
}>;

const matchesRecordingKind = (activity: WorkspaceActivity, kind: RecordingActivityKind): boolean => {
    if (kind === 'demonstration') {
        return activity.kind === 'recording'
            || (activity.kind === 'teach' && activity.teachKind === 'demonstration')
            || (activity.kind === 'agent' && activity.humanControl === 'teach');
    }
    return (activity.kind === 'teach' && activity.teachKind === kind)
        || (activity.kind === 'agent' && activity.humanControl === 'teach');
};

export const beginRecordingActivity = (
    coordinator: WorkspaceActivityCoordinator,
    kind: RecordingActivityKind,
    operation: string,
): RecordingActivityLease => {
    const current = coordinator.read().activity;
    if (!current) {
        const acquired = coordinator.acquire(kind === 'demonstration'
            ? {kind: 'recording', phase: 'setup'}
            : {kind: 'teach', teachKind: kind, phase: 'setup'});
        if (!acquired.ok) {
            throw new ActionError(ERROR_CODES.ERR_BAD_STATE, `${operation} could not acquire the workspace Activity`);
        }
        return {activity: acquired.activity, acquired: true};
    }
    if (!matchesRecordingKind(current, kind)) {
        throw new ActionError(
            ERROR_CODES.ERR_BAD_STATE,
            `${operation} blocked by workspace Activity ${current.kind}:${current.activityId}`,
        );
    }
    return {activity: current, acquired: false};
};

export const requireRecordingActivity = (
    coordinator: WorkspaceActivityCoordinator,
    kind: RecordingActivityKind,
    operation: string,
): WorkspaceActivity => {
    const current = coordinator.read().activity;
    if (!current || !matchesRecordingKind(current, kind)) {
        throw new ActionError(ERROR_CODES.ERR_BAD_STATE, `${operation} requires the active ${kind} Recording Activity`);
    }
    return current;
};

export const updateRecordingActivity = (
    coordinator: WorkspaceActivityCoordinator,
    activityId: string,
    phase: WorkspaceActivityPhase,
    operation: string,
): WorkspaceActivity => {
    const updated = coordinator.update(activityId, {phase});
    if (!updated.ok) {
        throw new ActionError(ERROR_CODES.ERR_BAD_STATE, `${operation} lost its Workspace Activity`);
    }
    return updated.activity;
};

export const finishRecordingActivity = (
    coordinator: WorkspaceActivityCoordinator,
    activity: WorkspaceActivity,
    outcome: 'review' | 'terminal',
): void => {
    if (activity.kind === 'agent') {
        const phase: WorkspaceActivityPhase = outcome === 'review' ? 'review' : 'waiting';
        updateRecordingActivity(coordinator, activity.activityId, phase, 'recording.finish');
        return;
    }
    if (outcome === 'review') {
        updateRecordingActivity(coordinator, activity.activityId, 'review', 'recording.finish');
        return;
    }
    coordinator.release(activity.activityId);
};

export const recordingActivityStatus = (
    coordinator: WorkspaceActivityCoordinator,
    kind: RecordingActivityKind,
): 'idle' | 'recording' | 'review' => {
    const current = coordinator.read().activity;
    if (!current || !matchesRecordingKind(current, kind)) {return 'idle';}
    if (current.phase === 'recording') {return 'recording';}
    if (current.phase === 'review') {return 'review';}
    return 'idle';
};
