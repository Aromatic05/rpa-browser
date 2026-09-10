import crypto from 'node:crypto';
import type {EntityKind, EntityRef} from '../presentation/contracts';

export type EntityRevealMode = 'hover' | 'reveal';

export type RegisterEntityInput = Readonly<{
    label: string;
    profileName: string;
    entityKey: string;
    businessTag: string;
    tabName?: string;
}>;

export type EntityKindQuery = Readonly<Pick<
    RegisterEntityInput,
    'profileName' | 'entityKey' | 'businessTag'
>>;

export type EntityKindResolver = (input: EntityKindQuery) => EntityKind;

export type EntityRevealPortInput = Readonly<{
    profileName: string;
    businessTag: string;
    tabName?: string;
    mode: EntityRevealMode;
    highlightMs?: number;
}>;

export type EntityRevealPortResult =
    | Readonly<{status: 'highlighted'}>
    | Readonly<{status: 'stale' | 'unresolved' | 'ambiguous'; message: string}>;

export type EntityRevealPort = (input: EntityRevealPortInput) => Promise<EntityRevealPortResult>;

export type EntityRevealResult =
    | Readonly<{status: 'highlighted'; entity: EntityRef}>
    | Readonly<{status: 'stale' | 'unresolved' | 'ambiguous'; entity: EntityRef; message: string}>;

export type WorkbenchEntityService = Readonly<{
    register: (input: RegisterEntityInput) => EntityRef;
    get: (revealTarget: string) => EntityRef | null;
    reveal: (revealTarget: string, mode: EntityRevealMode, highlightMs?: number) => Promise<EntityRevealResult>;
    forget: (revealTarget: string) => boolean;
}>;

type StoredEntity = Readonly<{
    ref: EntityRef;
    input: RegisterEntityInput;
}>;

export type WorkbenchEntityServiceOptions = Readonly<{
    resolveKind: EntityKindResolver;
    revealEntity: EntityRevealPort;
    now?: () => number;
}>;

const publicRef = (stored: StoredEntity, resolvable: boolean): EntityRef => ({
    ...stored.ref,
    resolvable,
});

export const createWorkbenchEntityService = (
    options: WorkbenchEntityServiceOptions,
): WorkbenchEntityService => {
    const entities = new Map<string, StoredEntity>();

    const register = (input: RegisterEntityInput): EntityRef => {
        const revealTarget = crypto.randomUUID();
        const entityId = crypto.randomUUID();
        const ref: EntityRef = Object.freeze({
            entityId,
            label: input.label,
            kind: options.resolveKind({
                profileName: input.profileName,
                entityKey: input.entityKey,
                businessTag: input.businessTag,
            }),
            ...(input.tabName ? {pageOrTab: input.tabName} : {}),
            revealTarget,
            sensitivity: 'none',
            resolvable: true,
        });
        entities.set(revealTarget, Object.freeze({ref, input: structuredClone(input)}));
        return ref;
    };

    const getStored = (revealTarget: string): StoredEntity | null => entities.get(revealTarget) ?? null;

    const reveal = async (
        revealTarget: string,
        mode: EntityRevealMode,
        highlightMs?: number,
    ): Promise<EntityRevealResult> => {
        const stored = getStored(revealTarget);
        if (!stored) {
            const stale: EntityRef = {
                entityId: revealTarget,
                label: 'entity',
                kind: 'unknown',
                revealTarget,
                sensitivity: 'none',
                resolvable: false,
            };
            return {status: 'stale', entity: stale, message: 'entity reference is no longer available'};
        }
        const result = await options.revealEntity({
            profileName: stored.input.profileName,
            businessTag: stored.input.businessTag,
            ...(stored.input.tabName ? {tabName: stored.input.tabName} : {}),
            mode,
            ...(highlightMs === undefined ? {} : {highlightMs}),
        });
        if (result.status === 'highlighted') {
            return {status: 'highlighted', entity: publicRef(stored, true)};
        }
        return {status: result.status, entity: publicRef(stored, false), message: result.message};
    };

    return {
        register,
        get: (revealTarget) => {
            const stored = getStored(revealTarget);
            return stored ? publicRef(stored, true) : null;
        },
        reveal,
        forget: (revealTarget) => entities.delete(revealTarget),
    };
};
