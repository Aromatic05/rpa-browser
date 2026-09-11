/**
 * Workspace-domain sanitizers: Teach/Annotate authoring, the Library summary,
 * history, and the authoritative WorkspaceProductView itself.
 */
import {isProductFault, type ProductFault} from '@rpa/shared/product';
import type {
    AnnotateView,
    AutomationSummary,
    BusinessArea,
    DemonstrationSummary,
    LibraryHealth,
    LibrarySummary,
    PageKnowledgeSummary,
    ProductOperationState,
    ProcedureSummary,
    RecoverySummary,
    TaskHistoryEntry,
    TeachKind,
    TeachView,
    WorkspaceActivityView,
    WorkspaceProductView,
} from "../contracts/product";
import {
    asBoolean,
    asNonEmptyString,
    asNumber,
    asString,
    asStringArray,
    isAnnotateStage,
    isConnection,
    isLibraryHealth,
    isOutcome,
    isRecord,
    isTeachKind,
    isTeachPhase,
    isWorkspaceActivityKind,
    isWorkspaceActivityPhase,
} from './guards.js';
import { sanitizeTaskView } from './sanitize.js';

export const sanitizeWorkspaceActivity = (raw: unknown): WorkspaceActivityView => {
    if (!isRecord(raw)) {
        return {revision: 0, kind: 'idle', humanControl: 'none'};
    }
    const kind = isWorkspaceActivityKind(raw.kind) ? raw.kind : 'idle';
    if (kind === 'idle') {
        return {revision: asNumber(raw.revision) ?? 0, kind: 'idle', humanControl: 'none'};
    }
    const phase = isWorkspaceActivityPhase(raw.phase) ? raw.phase : undefined;
    const humanControl = raw.humanControl === 'manual'
        || raw.humanControl === 'teach'
        || raw.humanControl === 'annotate'
        ? raw.humanControl
        : 'none';
    const teachKind = isTeachKind(raw.teachKind) ? raw.teachKind : undefined;
    return {
        revision: asNumber(raw.revision) ?? 0,
        kind,
        ...(phase ? {phase} : {}),
        ...(kind === 'agent' && asNonEmptyString(raw.ownerTaskId)
            ? {ownerTaskId: asNonEmptyString(raw.ownerTaskId)}
            : {}),
        humanControl,
        ...(teachKind ? {teachKind} : {}),
    };
};

const sanitizeTeachReview = (raw: unknown): TeachView['review'] | undefined => {
    if (!isRecord(raw)) {
        return undefined;
    }
    const summary = asNonEmptyString(raw.summary);
    if (!summary) {
        return undefined;
    }
    return {
        summary,
        stepSummaries: asStringArray(raw.stepSummaries),
        canSave: asBoolean(raw.canSave) ?? false,
    };
};

const sanitizeBusinessAreas = (raw: unknown): BusinessArea[] => {
    if (!Array.isArray(raw)) {
        return [];
    }
    return raw.flatMap((item) => {
        if (!isRecord(item)) {
            return [];
        }
        const profileName = asNonEmptyString(item.profileName);
        const label = asNonEmptyString(item.label);
        if (!profileName || !label) {
            return [];
        }
        return [{
            profileName,
            label,
            entityCount: asNumber(item.entityCount) ?? 0,
            selector: asNonEmptyString(item.selector),
        }];
    });
};

const sanitizeTeachView = (raw: unknown): TeachView | undefined => {
    if (!isRecord(raw)) {
        return undefined;
    }
    const teachKind = isTeachKind(raw.teachKind) ? raw.teachKind : undefined;
    const phase = isTeachPhase(raw.phase) ? raw.phase : undefined;
    if (!teachKind || !phase) {
        return undefined;
    }
    return {
        teachKind,
        phase,
        stepCount: asNumber(raw.stepCount) ?? 0,
        businessAreas: sanitizeBusinessAreas(raw.businessAreas),
        selectedBusinessArea: asNonEmptyString(raw.selectedBusinessArea),
        unsavedAsset: asBoolean(raw.unsavedAsset) ?? false,
        operation: sanitizeNullOperation(raw.operation),
        interrupted: asBoolean(raw.interrupted),
        review: sanitizeTeachReview(raw.review),
    };
};

const sanitizeSavedSummary = (raw: unknown): AnnotateView['savedSummary'] | undefined => {
    if (!isRecord(raw)) {
        return undefined;
    }
    const profileName = asNonEmptyString(raw.profileName);
    if (!profileName) {
        return undefined;
    }
    const entityCount = asNumber(raw.entityCount);
    return { profileName, ...(entityCount === undefined ? {} : { entityCount }) };
};

const sanitizeAnnotateView = (raw: unknown): AnnotateView | undefined => {
    if (!isRecord(raw)) {
        return undefined;
    }
    return {
        active: asBoolean(raw.active) ?? false,
        canvasOpen: asBoolean(raw.canvasOpen) ?? false,
        stage: isAnnotateStage(raw.stage) ? raw.stage : undefined,
        dirty: asBoolean(raw.dirty) ?? false,
        operation: sanitizeNullOperation(raw.operation),
        savedSummary: sanitizeSavedSummary(raw.savedSummary),
    };
};

const sanitizeAuthoring = (raw: unknown): WorkspaceProductView['authoring'] => {
    if (!isRecord(raw)) {
        return undefined;
    }
    const teach = sanitizeTeachView(raw.teach);
    const annotate = sanitizeAnnotateView(raw.annotate);
    if (!teach && !annotate) {
        return undefined;
    }
    return { ...(teach ? { teach } : {}), ...(annotate ? { annotate } : {}) };
};

const sanitizeHealth = (raw: unknown): LibraryHealth | undefined =>
    isLibraryHealth(raw) ? raw : undefined;

const sanitizeAutomations = (raw: unknown): AutomationSummary[] => {
    if (!Array.isArray(raw)) {
        return [];
    }
    return raw.flatMap((item) => {
        if (!isRecord(item)) {
            return [];
        }
        const name = asNonEmptyString(item.name);
        if (!name) {
            return [];
        }
        return [{ name, description: asString(item.description), status: asString(item.status), health: sanitizeHealth(item.health) }];
    });
};

const sanitizeNames = (raw: unknown): Array<{ name: string; label?: string; health?: LibraryHealth }> => {
    if (!Array.isArray(raw)) {
        return [];
    }
    return raw.flatMap((item) => {
        if (!isRecord(item)) {
            return [];
        }
        const name = asNonEmptyString(item.name);
        if (!name) {
            return [];
        }
        const health = sanitizeHealth(item.health);
        const label = asNonEmptyString(item.label);
        return [{ name, ...(label ? {label} : {}), ...(health ? { health } : {}) }];
    });
};

const sanitizeProcedures = (raw: unknown): ProcedureSummary[] => sanitizeNames(raw);

const sanitizeRecoveries = (raw: unknown): RecoverySummary[] => sanitizeNames(raw);

const sanitizeDemonstrations = (raw: unknown): DemonstrationSummary[] => {
    if (!Array.isArray(raw)) {
        return [];
    }
    return raw.flatMap((item) => {
        if (!isRecord(item)) {
            return [];
        }
        const name = asNonEmptyString(item.name);
        if (!name) {
            return [];
        }
        return [{ name, stepCount: asNumber(item.stepCount) ?? 0, health: sanitizeHealth(item.health) }];
    });
};

const sanitizePageKnowledge = (raw: unknown): PageKnowledgeSummary[] => {
    if (!Array.isArray(raw)) {
        return [];
    }
    return raw.flatMap((item) => {
        if (!isRecord(item)) {
            return [];
        }
        const profileName = asNonEmptyString(item.profileName);
        const label = asNonEmptyString(item.label);
        if (!profileName || !label) {
            return [];
        }
        return [
            {
                profileName,
                label,
                pageKind: asString(item.pageKind),
                urlPattern: asString(item.urlPattern),
                entityCount: asNumber(item.entityCount) ?? 0,
                health: sanitizeHealth(item.health),
            },
        ];
    });
};

const sanitizeLibrary = (raw: unknown): LibrarySummary => {
    const record = isRecord(raw) ? raw : {};
    return {
        automations: sanitizeAutomations(record.automations),
        procedures: sanitizeProcedures(record.procedures),
        recoveries: sanitizeRecoveries(record.recoveries),
        demonstrations: sanitizeDemonstrations(record.demonstrations),
        pageKnowledge: sanitizePageKnowledge(record.pageKnowledge),
    };
};

const sanitizeHistory = (raw: unknown): TaskHistoryEntry[] => {
    if (!Array.isArray(raw)) {
        return [];
    }
    return raw.flatMap((item) => {
        if (!isRecord(item)) {
            return [];
        }
        const taskId = asNonEmptyString(item.taskId);
        const outcome = isOutcome(item.outcome) ? item.outcome : undefined;
        const title = asNonEmptyString(item.title);
        if (!taskId || !outcome || !title) {
            return [];
        }
        return [{ taskId, outcome, title, endedAt: asNumber(item.endedAt) ?? 0 }];
    });
};

const sanitizeProductFault = (raw: unknown): ProductFault | undefined =>
    isProductFault(raw) ? structuredClone(raw) : undefined;

const sanitizeNullOperation = (raw: unknown): ProductOperationState<null> | undefined => {
    if (!isRecord(raw)) {return undefined;}
    if (raw.status === 'pending') {return {status: 'pending'};}
    if (raw.status === 'succeeded' && raw.value === null) {return {status: 'succeeded', value: null};}
    if (raw.status === 'rejected' || raw.status === 'failed') {
        const fault = sanitizeProductFault(raw.fault);
        return fault ? {status: raw.status, fault} : undefined;
    }
    return undefined;
};

/**
 * Normalize a raw backend workspace projection into the typed product view.
 * Malformed or missing optional fields settle to the neutral baseline; the
 * result never contains internal ids or raw artifact bodies.
 */
export const sanitizeWorkspaceView = (raw: unknown): WorkspaceProductView => {
    const record = isRecord(raw) ? raw : {};
    const authoring = sanitizeAuthoring(record.authoring);
    const activeTask = sanitizeTaskView(record.activeTask);
    return {
        workspace: asNonEmptyString(record.workspace) ?? '',
        modelConfigured: asBoolean(record.modelConfigured) ?? undefined,
        activity: sanitizeWorkspaceActivity(record.activity),
        connection: isConnection(record.connection) ? record.connection : 'connected',
        activeTask: activeTask ?? undefined,
        authoring,
        librarySummary: sanitizeLibrary(record.librarySummary),
        libraryUnavailable: asBoolean(record.libraryUnavailable) ?? undefined,
        history: sanitizeHistory(record.history),
        startFault: sanitizeProductFault(record.startFault),
        reconnectAttempts: asNumber(record.reconnectAttempts),
        lastKnownAt: asNumber(record.lastKnownAt),
    };
};