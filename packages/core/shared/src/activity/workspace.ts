export type WorkspaceActivityKind = 'agent' | 'run' | 'recording' | 'replay' | 'annotate' | 'teach';

export type WorkspaceActivityPhase = 'setup' | 'active' | 'recording' | 'review' | 'waiting' | 'stopping';

export type WorkspaceHumanControl = 'none' | 'manual' | 'teach' | 'annotate';

export type WorkspaceActivityOwner = Readonly<{
    kind: WorkspaceActivityKind;
    ownerId?: string;
    teachKind?: string;
    phase?: WorkspaceActivityPhase;
}>;

export type WorkspaceActivity = Readonly<{
    activityId: string;
    workspaceId: string;
    kind: WorkspaceActivityKind;
    phase: WorkspaceActivityPhase;
    revision: number;
    startedAt: number;
    ownerId?: string;
    teachKind?: string;
    humanControl: WorkspaceHumanControl;
}>;

export type WorkspaceActivitySnapshot = Readonly<{
    workspaceId: string;
    revision: number;
    activity: WorkspaceActivity | null;
}>;

export type WorkspaceActivityAcquire =
    | Readonly<{ok: true; activity: WorkspaceActivity}>
    | Readonly<{ok: false; reason: 'activity-conflict'; current: WorkspaceActivity}>;

export type WorkspaceActivityUpdate =
    | Readonly<{ok: true; activity: WorkspaceActivity}>
    | Readonly<{ok: false; reason: 'activity-stale' | 'activity-missing'; current: WorkspaceActivity | null}>;

export type WorkspaceActivityCoordinator = Readonly<{
    read: () => WorkspaceActivitySnapshot;
    acquire: (owner: WorkspaceActivityOwner) => WorkspaceActivityAcquire;
    update: (
        activityId: string,
        patch: Readonly<{
            phase?: WorkspaceActivityPhase;
            humanControl?: WorkspaceHumanControl;
            teachKind?: string;
        }>,
    ) => WorkspaceActivityUpdate;
    release: (activityId: string) => boolean;
    runExclusive: <T>(activityId: string, operation: string, run: () => Promise<T>) => Promise<T>;
}>;

export type WorkspaceActivityCoordinatorOptions = Readonly<{
    workspaceId: string;
    now?: () => number;
    createId?: () => string;
}>;

export const createWorkspaceActivityCoordinator = (
    options: WorkspaceActivityCoordinatorOptions,
): WorkspaceActivityCoordinator => {
    const now = options.now ?? Date.now;
    let revision = 0;
    let active: WorkspaceActivity | null = null;
    let nextId = 0;
    let operationTail: Promise<void> = Promise.resolve();

    const snapshot = (): WorkspaceActivitySnapshot => Object.freeze({
        workspaceId: options.workspaceId,
        revision,
        activity: active ? Object.freeze({...active}) : null,
    });

    const replace = (patch: Readonly<Partial<WorkspaceActivity>>): WorkspaceActivity => {
        if (!active) {throw new Error('workspace activity is not active');}
        revision += 1;
        active = Object.freeze({...active, ...patch, revision});
        return active;
    };

    return Object.freeze({
        read: snapshot,
        acquire: (owner) => {
            if (active) {return {ok: false, reason: 'activity-conflict', current: active};}
            revision += 1;
            const activityId = options.createId?.() ?? `${options.workspaceId}:activity:${String(++nextId)}`;
            active = Object.freeze({
                activityId,
                workspaceId: options.workspaceId,
                kind: owner.kind,
                phase: owner.phase ?? (owner.kind === 'teach' ? 'setup' : 'active'),
                revision,
                startedAt: now(),
                ...(owner.ownerId === undefined ? {} : {ownerId: owner.ownerId}),
                ...(owner.teachKind === undefined ? {} : {teachKind: owner.teachKind}),
                humanControl: 'none',
            });
            return {ok: true, activity: active};
        },
        update: (activityId, patch) => {
            if (!active) {return {ok: false, reason: 'activity-missing', current: null};}
            if (active.activityId !== activityId) {return {ok: false, reason: 'activity-stale', current: active};}
            return {ok: true, activity: replace(patch)};
        },
        release: (activityId) => {
            if (!active || active.activityId !== activityId) {return false;}
            revision += 1;
            active = null;
            return true;
        },
        runExclusive: async <T>(activityId: string, _operation: string, run: () => Promise<T>): Promise<T> => {
            const previous = operationTail;
            let release!: () => void;
            operationTail = new Promise<void>((resolve) => {release = resolve;});
            await previous;
            try {
                if (!active || active.activityId !== activityId) {
                    throw new Error(`workspace activity is no longer active: ${activityId}`);
                }
                return await run();
            } finally {
                release();
            }
        },
    });
};
