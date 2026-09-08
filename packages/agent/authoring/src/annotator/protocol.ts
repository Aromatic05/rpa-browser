import {ActionError, ERROR_CODES} from '@rpa/shared/action';
import type {AnnotatorApplyPayload, AnnotatorDraft, AnnotatorPickPayload} from '@rpa/shared/annotator';

export type AnnotatorProtocol = 'projection-v1' | 'canvas-v1';

export type AnnotatorEnvelope = Readonly<{
    protocol: AnnotatorProtocol;
    payload: Record<string, unknown>;
}>;

export type ProjectionOpenPayload = Readonly<{
    profileName?: string;
    tabName?: string;
}>;

export type ProjectionRecognizePayload = ProjectionOpenPayload & Readonly<{
    refresh?: boolean;
}>;

export type ProjectionPickPayload = Readonly<{
    pick: AnnotatorPickPayload;
    tabName?: string;
}>;

export type ProjectionApplyPayload = Readonly<{
    apply: AnnotatorApplyPayload;
    tabName?: string;
}>;

export type ProjectionCheckPayload = Readonly<{
    draft: AnnotatorDraft;
    tabName?: string;
}>;

export type ProjectionSavePayload = ProjectionCheckPayload & Readonly<{
    expectedRevision?: string | null;
}>;

export const parseAnnotatorEnvelope = (value: unknown): AnnotatorEnvelope => {
    const raw = requirePayload(value);
    const protocol = requireAnnotatorProtocol(raw);
    const {annotatorProtocol: _protocol, ...payload} = raw;
    return {protocol, payload};
};

export const parseProjectionOpenPayload = (payload: Readonly<Record<string, unknown>>): ProjectionOpenPayload => {
    assertAllowedKeys(payload, ['profileName', 'tabName']);
    return compact({profileName: optionalProfileName(payload), tabName: optionalTabName(payload)});
};

export const parseProjectionRecognizePayload = (
    payload: Readonly<Record<string, unknown>>,
): ProjectionRecognizePayload => {
    assertAllowedKeys(payload, ['profileName', 'refresh', 'tabName']);
    assertOptionalBoolean(payload.refresh, 'refresh');
    return compact({
        profileName: optionalProfileName(payload),
        tabName: optionalTabName(payload),
        refresh: payload.refresh as boolean | undefined,
    });
};

export const parseProjectionPickPayload = (payload: Readonly<Record<string, unknown>>): ProjectionPickPayload => {
    assertAllowedKeys(payload, ['point', 'tabName']);
    return compact({pick: requirePoint(payload), tabName: optionalTabName(payload)});
};

export const parseProjectionApplyPayload = (payload: Readonly<Record<string, unknown>>): ProjectionApplyPayload => {
    assertAllowedKeys(payload, ['draft', 'targetId', 'semantic', 'tabName']);
    return compact({apply: requireApply(payload), tabName: optionalTabName(payload)});
};

export const parseProjectionCheckPayload = (payload: Readonly<Record<string, unknown>>): ProjectionCheckPayload => {
    assertAllowedKeys(payload, ['draft', 'tabName']);
    return compact({draft: requireDraft(payload), tabName: optionalTabName(payload)});
};

export const parseProjectionSavePayload = (payload: Readonly<Record<string, unknown>>): ProjectionSavePayload => {
    assertAllowedKeys(payload, ['draft', 'tabName', 'expectedRevision']);
    return compact({
        draft: requireDraft(payload),
        tabName: optionalTabName(payload),
        expectedRevision: optionalExpectedRevision(payload),
    });
};

const requireAnnotatorProtocol = (payload: Readonly<Record<string, unknown>>): AnnotatorProtocol => {
    if (payload.annotatorProtocol === 'projection-v1' || payload.annotatorProtocol === 'canvas-v1') {
        return payload.annotatorProtocol;
    }
    if (payload.annotatorProtocol === undefined) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'annotatorProtocol is required');
    }
    const received = typeof payload.annotatorProtocol === 'string'
        ? payload.annotatorProtocol
        : Array.isArray(payload.annotatorProtocol)
            ? 'array'
            : typeof payload.annotatorProtocol;
    throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, `unsupported annotator protocol: ${received}`);
};

const requirePayload = (value: unknown): Record<string, unknown> => {
    if (value === undefined) {return {};}
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'annotator payload must be an object');
    }
    return value as Record<string, unknown>;
};

const assertAllowedKeys = (payload: Readonly<Record<string, unknown>>, allowed: readonly string[]): void => {
    const allowedKeys = new Set(allowed);
    const unknown = Object.keys(payload).filter((key) => !allowedKeys.has(key));
    if (unknown.length > 0) {
        throw new ActionError(
            ERROR_CODES.ERR_BAD_ARGS,
            `unsupported annotator payload fields: ${unknown.join(', ')}`,
            {unknownFields: unknown},
        );
    }
};

const optionalProfileName = (payload: Readonly<Record<string, unknown>>): string | undefined => {
    if (payload.profileName === undefined) {return undefined;}
    if (typeof payload.profileName !== 'string' || !payload.profileName.trim()) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'profileName must be a non-empty string');
    }
    return payload.profileName.trim();
};

const optionalTabName = (payload: Readonly<Record<string, unknown>>): string | undefined => {
    if (payload.tabName === undefined) {return undefined;}
    if (typeof payload.tabName !== 'string' || !payload.tabName.trim()) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'tabName must be a non-empty string');
    }
    return payload.tabName.trim();
};

const optionalExpectedRevision = (payload: Readonly<Record<string, unknown>>): string | null | undefined => {
    if (payload.expectedRevision === undefined) {return undefined;}
    if (payload.expectedRevision === null) {return null;}
    if (typeof payload.expectedRevision !== 'string' || !payload.expectedRevision) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'expectedRevision must be a non-empty string or null');
    }
    return payload.expectedRevision;
};

const requirePoint = (payload: Readonly<Record<string, unknown>>): AnnotatorPickPayload => {
    if (!payload.point || typeof payload.point !== 'object' || Array.isArray(payload.point)) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'annotator pick requires point');
    }
    const point = payload.point as Record<string, unknown>;
    assertAllowedKeys(point, ['x', 'y']);
    if (typeof point.x !== 'number' || !Number.isFinite(point.x)
        || typeof point.y !== 'number' || !Number.isFinite(point.y)) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'annotator point x and y must be finite numbers');
    }
    return {point: {x: point.x, y: point.y}};
};

const requireDraft = (payload: Readonly<Record<string, unknown>>): AnnotatorDraft => {
    if (!payload.draft || typeof payload.draft !== 'object' || Array.isArray(payload.draft)) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'annotator check/save requires draft');
    }
    const draft = payload.draft as Record<string, unknown>;
    assertAllowedKeys(draft, ['profileName', 'page', 'match', 'annotation']);
    if (typeof draft.profileName !== 'string' || !draft.profileName.trim()) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'draft.profileName must be a non-empty string');
    }
    return {
        profileName: draft.profileName.trim(),
        page: draft.page === undefined ? undefined : structuredClone(draft.page) as AnnotatorDraft['page'],
        match: structuredClone(draft.match) as AnnotatorDraft['match'],
        annotation: structuredClone(draft.annotation) as AnnotatorDraft['annotation'],
    };
};

const requireApply = (payload: Readonly<Record<string, unknown>>): AnnotatorApplyPayload => {
    const draft = requireDraft(payload);
    if (typeof payload.targetId !== 'string' || !payload.targetId.trim()) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'annotator apply requires targetId');
    }
    if (!payload.semantic || typeof payload.semantic !== 'object' || Array.isArray(payload.semantic)) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'annotator apply requires semantic');
    }
    return {draft, targetId: payload.targetId.trim(), semantic: requireSemantic(payload.semantic)};
};

const requireSemantic = (value: unknown): AnnotatorApplyPayload['semantic'] => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'annotator apply semantic must be an object');
    }
    const semantic = value as Record<string, unknown>;
    const displayName = optionalString(semantic.displayName, 'semantic.displayName');
    switch (semantic.kind) {
        case 'entity': {
            assertAllowedKeys(semantic, ['kind', 'businessTag', 'entityKey', 'displayName', 'entityKind']);
            const entityKind = semantic.entityKind === undefined ? undefined : requireEntityKind(semantic.entityKind);
            const entityKey = semantic.entityKey === undefined ? undefined : requireEntityKey(semantic.entityKey);
            return {
                kind: 'entity',
                businessTag: requiredString(semantic.businessTag, 'semantic.businessTag'),
                ...(entityKey ? {entityKey} : {}),
                ...(displayName ? {displayName} : {}),
                ...(entityKind ? {entityKind} : {}),
            };
        }
        case 'field':
            assertAllowedKeys(semantic, ['kind', 'fieldKey', 'displayName']);
            return {kind: 'field', fieldKey: requiredString(semantic.fieldKey, 'semantic.fieldKey'), ...(displayName ? {displayName} : {})};
        case 'action':
            assertAllowedKeys(semantic, ['kind', 'actionIntent', 'displayName']);
            return {kind: 'action', actionIntent: requiredString(semantic.actionIntent, 'semantic.actionIntent'), ...(displayName ? {displayName} : {})};
        case 'column': {
            assertAllowedKeys(semantic, ['kind', 'fieldKey', 'displayName', 'columnKind']);
            const columnKind = semantic.columnKind === undefined ? undefined : requireColumnKind(semantic.columnKind);
            return {
                kind: 'column',
                fieldKey: requiredString(semantic.fieldKey, 'semantic.fieldKey'),
                ...(displayName ? {displayName} : {}),
                ...(columnKind ? {columnKind} : {}),
            };
        }
        case 'primary-key':
            assertAllowedKeys(semantic, ['kind', 'fieldKey']);
            return {kind: 'primary-key', fieldKey: requiredString(semantic.fieldKey, 'semantic.fieldKey')};
        case 'table-action':
            assertAllowedKeys(semantic, ['kind', 'actionIntent', 'displayName']);
            return {kind: 'table-action', actionIntent: requiredString(semantic.actionIntent, 'semantic.actionIntent'), ...(displayName ? {displayName} : {})};
        default:
            throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'annotator apply semantic.kind is invalid');
    }
};

const requiredString = (value: unknown, field: string): string => {
    if (typeof value !== 'string' || !value.trim()) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, `${field} must be a non-empty string`);
    }
    return value.trim();
};

const optionalString = (value: unknown, field: string): string | undefined =>
    value === undefined ? undefined : requiredString(value, field);

const requireEntityKind = (
    value: unknown,
): NonNullable<Extract<AnnotatorApplyPayload['semantic'], {kind: 'entity'}>['entityKind']> => {
    const kinds = new Set(['form', 'table', 'dialog', 'list', 'panel', 'toolbar', 'kv']);
    if (typeof value !== 'string' || !kinds.has(value)) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'semantic.entityKind is invalid');
    }
    return value as NonNullable<Extract<AnnotatorApplyPayload['semantic'], {kind: 'entity'}>['entityKind']>;
};

const requireEntityKey = (value: unknown): string => {
    const entityKey = requiredString(value, 'semantic.entityKey');
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(entityKey)) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'semantic.entityKey must be a valid identifier');
    }
    return entityKey;
};

const requireColumnKind = (
    value: unknown,
): NonNullable<Extract<AnnotatorApplyPayload['semantic'], {kind: 'column'}>['columnKind']> => {
    const kinds = new Set(['text', 'number', 'date', 'status']);
    if (typeof value !== 'string' || !kinds.has(value)) {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, 'semantic.columnKind is invalid');
    }
    return value as NonNullable<Extract<AnnotatorApplyPayload['semantic'], {kind: 'column'}>['columnKind']>;
};

const assertOptionalBoolean = (value: unknown, field: string): void => {
    if (value !== undefined && typeof value !== 'boolean') {
        throw new ActionError(ERROR_CODES.ERR_BAD_ARGS, `${field} must be a boolean`);
    }
};

const compact = <T extends Record<string, unknown>>(value: T): T =>
    Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
