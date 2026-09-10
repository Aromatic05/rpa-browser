import fs from 'node:fs';
import path from 'node:path';
import type {StepFile, StepResolveFile} from '@rpa/script/steps';
import {validateStepFileForSerialization, validateStepResolveFileForSerialization} from '@rpa/script/steps';
import type {RecordedTabRef, WorkflowRecording} from '../../artifact/recording';
import {invalidWorkflowArtifact} from '../../artifact/error';
import {requireArtifactName} from '../../artifact/name';
import {listDirectories, readValidatedYamlFile, readYamlFile, removePath, workflowArtifactPath, writeYamlFile} from '../fs';
import type {WorkflowCodec} from '../store';

const recordingDir = (workflowName: string, recordingName: string): string =>
    workflowArtifactPath(workflowName, 'recordings', requireArtifactName(recordingName, 'recording name'));

type PersistedStepIdentity = Readonly<{id: string; name: string; args: unknown}>;

type LegacyRecordingMetadataV1 = Readonly<{
    version: 1;
    recordingName: string;
    workspaceName: string;
    entryUrl?: string;
    activeTabRef: string;
    initialTabs: Array<{tabName: string; tabRef: string; url: string; title: string; active: boolean}>;
    tabs: Array<{tabName: string; url?: string}>;
    createdAt?: number;
    stepCount?: number;
}>;

const asRecordedTabRef = (value: string): RecordedTabRef => value as RecordedTabRef;

export const createRecordingCodec = (workflowName: string): WorkflowCodec<WorkflowRecording> => ({
    kind: 'recording',
    is: (value: unknown): value is WorkflowRecording =>
        isRecord(value) && value.kind === 'recording' && typeof value.name === 'string' && isArtifactName(value.name),
    load: (name) => {
        const dir = recordingDir(workflowName, name);
        if (!fs.existsSync(dir)) {return null;}
        try {
            const stepsFile = readValidatedYamlFile<StepFile>(path.join(dir, 'steps.yaml'), validateStepFileForSerialization);
            const recording = parseRecordingMetadata(readYamlFile(path.join(dir, 'recording.yaml')), stepsFile.steps);
            assertRecordingIdentity(recording, name);
            const resolveFile = readOptionalResolveFile(path.join(dir, 'step_resolve.yaml'));
            return {kind: 'recording', name, recording, steps: stepsFile.steps, stepResolves: resolveFile?.resolves ?? {}};
        } catch (error) {
            throw invalidWorkflowArtifact('recording', name, error);
        }
    },
    list: () => listDirectories(workflowArtifactPath(workflowName, 'recordings'))
        .filter(isArtifactName)
        .map((name) => createRecordingCodec(workflowName).load(name))
        .filter((item): item is WorkflowRecording => item !== null),
    save: (value) => {
        const recording = parseRecordingMetadata(structuredClone(value.recording), value.steps);
        assertRecordingIdentity(recording, value.name);
        const dir = recordingDir(workflowName, value.name);
        const stepsFile: StepFile = {
            version: 1,
            steps: value.steps.map((step) => ({id: step.id, name: step.name, args: step.args, entityRules: step.entityRules})) as StepFile['steps'],
        };
        validateStepFileForSerialization(stepsFile);
        const stepResolveFile: StepResolveFile = {version: 1, resolves: value.stepResolves};
        validateStepResolveFileForSerialization(stepResolveFile);
        writeYamlFile(path.join(dir, 'recording.yaml'), recording);
        writeYamlFile(path.join(dir, 'steps.yaml'), stepsFile);
        if (process.env.RPA_RECORD_DEBUG_STEPS === '1') {
            writeYamlFile(path.join(dir, 'steps.debug.yaml'), {version: 1, steps: value.steps});
        }
        writeYamlFile(path.join(dir, 'step_resolve.yaml'), stepResolveFile);
        return {...value, recording, stepResolves: stepResolveFile.resolves};
    },
    delete: (name) => {removePath(recordingDir(workflowName, name)); return true;},
});

const readOptionalResolveFile = (filePath: string): StepResolveFile | null => {
    try {return readValidatedYamlFile<StepResolveFile>(filePath, validateStepResolveFileForSerialization);}
    catch (error) {if (isMissingFile(error)) {return null;} throw error;}
};

const isMissingFile = (error: unknown): boolean =>
    typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';

const isArtifactName = (name: string): boolean => {
    try {requireArtifactName(name, 'recording name'); return true;} catch {return false;}
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const validateCommonMetadata = (value: Record<string, unknown>): void => {
    if (value.entryUrl !== undefined && typeof value.entryUrl !== 'string') {throw new Error('invalid recording entryUrl');}
    if (value.createdAt !== undefined && (typeof value.createdAt !== 'number' || !Number.isFinite(value.createdAt) || value.createdAt < 0)) {
        throw new Error('invalid recording createdAt');
    }
    if (value.stepCount !== undefined && (typeof value.stepCount !== 'number' || !Number.isInteger(value.stepCount) || value.stepCount < 0)) {
        throw new Error('invalid recording stepCount');
    }
};

const deriveLegacyStepTabRefs = (
    steps: readonly PersistedStepIdentity[],
    entryTabRef: RecordedTabRef,
): Record<string, RecordedTabRef> => {
    const refs: Record<string, RecordedTabRef> = {};
    let active: RecordedTabRef | undefined = entryTabRef;
    for (const step of steps) {
        const args = isRecord(step.args) ? step.args : {};
        const explicit = typeof args.tabName === 'string' && args.tabName.trim()
            ? asRecordedTabRef(args.tabName.trim())
            : undefined;
        if (step.name === 'browser.create_tab') {
            if (!explicit) {throw new Error(`legacy recording create_tab missing tab identity: ${step.id}`);}
            refs[step.id] = explicit;
            continue;
        }
        if (step.name === 'browser.switch_tab') {
            if (!explicit) {throw new Error(`legacy recording switch_tab missing tab identity: ${step.id}`);}
            refs[step.id] = explicit;
            active = explicit;
            continue;
        }
        if (step.name === 'browser.close_tab') {
            if (!explicit) {throw new Error(`legacy recording close_tab missing tab identity: ${step.id}`);}
            refs[step.id] = explicit;
            if (active === explicit) {active = undefined;}
            continue;
        }
        if (!active) {throw new Error(`legacy recording step has no active tab identity: ${step.id}`);}
        refs[step.id] = active;
    }
    return refs;
};

const parseRecordingMetadata = (
    value: unknown,
    steps: readonly PersistedStepIdentity[],
): WorkflowRecording['recording'] => {
    if (!isRecord(value) || typeof value.recordingName !== 'string' || typeof value.workspaceName !== 'string') {
        throw new Error('invalid recording metadata');
    }
    if (!value.recordingName.trim() || !value.workspaceName.trim()) {
        throw new Error('invalid recording metadata identity');
    }
    validateCommonMetadata(value);

    if (value.version === 1) {
        if (typeof value.activeTabRef !== 'string' || !value.activeTabRef.trim()
            || !Array.isArray(value.initialTabs) || !Array.isArray(value.tabs)
            || !value.initialTabs.every(isLegacyInitialTabMetadata) || !value.tabs.every(isLegacyTabMetadata)) {
            throw new Error('invalid legacy recording tab metadata');
        }
        const legacy = value as unknown as LegacyRecordingMetadataV1;
        const entryTabRef = asRecordedTabRef(legacy.activeTabRef.trim());
        return {
            version: 2,
            recordingName: legacy.recordingName,
            workspaceName: legacy.workspaceName,
            ...(legacy.entryUrl === undefined ? {} : {entryUrl: legacy.entryUrl}),
            entryTabRef,
            initialTabs: legacy.initialTabs.map((tab) => ({
                tabRef: asRecordedTabRef(tab.tabRef.trim()),
                url: tab.url,
                title: tab.title,
                active: tab.active,
            })),
            tabs: legacy.tabs.map((tab) => ({
                tabRef: asRecordedTabRef(tab.tabName.trim()),
                ...(tab.url === undefined ? {} : {url: tab.url}),
            })),
            stepTabRefs: deriveLegacyStepTabRefs(steps, entryTabRef),
            ...(legacy.createdAt === undefined ? {} : {createdAt: legacy.createdAt}),
            ...(legacy.stepCount === undefined ? {} : {stepCount: legacy.stepCount}),
        };
    }

    if (value.version !== 2 || typeof value.entryTabRef !== 'string' || !value.entryTabRef.trim()
        || !Array.isArray(value.initialTabs) || !Array.isArray(value.tabs) || !isRecord(value.stepTabRefs)
        || !value.initialTabs.every(isInitialTabMetadata) || !value.tabs.every(isTabMetadata)) {
        throw new Error('invalid recording tab metadata');
    }
    const stepTabRefs: Record<string, RecordedTabRef> = {};
    for (const [stepId, ref] of Object.entries(value.stepTabRefs)) {
        if (typeof ref !== 'string' || !ref.trim()) {throw new Error(`invalid recording step tab identity: ${stepId}`);}
        stepTabRefs[stepId] = asRecordedTabRef(ref.trim());
    }
    for (const step of steps) {
        if (!stepTabRefs[step.id]) {throw new Error(`recording step missing tab identity: ${step.id}`);}
    }
    return {
        version: 2,
        recordingName: value.recordingName,
        workspaceName: value.workspaceName,
        ...(value.entryUrl === undefined ? {} : {entryUrl: value.entryUrl as string}),
        entryTabRef: asRecordedTabRef(value.entryTabRef.trim()),
        initialTabs: value.initialTabs.map((tab) => {
            const item = tab as {tabRef: string; url: string; title: string; active: boolean};
            return {tabRef: asRecordedTabRef(item.tabRef.trim()), url: item.url, title: item.title, active: item.active};
        }),
        tabs: value.tabs.map((tab) => {
            const item = tab as {tabRef: string; url?: string};
            return {tabRef: asRecordedTabRef(item.tabRef.trim()), ...(item.url === undefined ? {} : {url: item.url})};
        }),
        stepTabRefs,
        ...(value.createdAt === undefined ? {} : {createdAt: value.createdAt as number}),
        ...(value.stepCount === undefined ? {} : {stepCount: value.stepCount as number}),
    };
};

const assertRecordingIdentity = (recording: WorkflowRecording['recording'], artifactName: string): void => {
    if (recording.recordingName !== artifactName) {
        throw new Error(`recording identity mismatch: artifact=${artifactName} recording.recordingName=${recording.recordingName}`);
    }
};

const isLegacyInitialTabMetadata = (value: unknown): boolean => isRecord(value)
    && typeof value.tabName === 'string' && value.tabName.trim().length > 0
    && typeof value.tabRef === 'string' && value.tabRef.trim().length > 0
    && typeof value.url === 'string' && typeof value.title === 'string' && typeof value.active === 'boolean';

const isLegacyTabMetadata = (value: unknown): boolean => isRecord(value)
    && typeof value.tabName === 'string' && value.tabName.trim().length > 0
    && (value.url === undefined || typeof value.url === 'string');

const isInitialTabMetadata = (value: unknown): boolean => isRecord(value)
    && typeof value.tabRef === 'string' && value.tabRef.trim().length > 0
    && typeof value.url === 'string' && typeof value.title === 'string' && typeof value.active === 'boolean';

const isTabMetadata = (value: unknown): boolean => isRecord(value)
    && typeof value.tabRef === 'string' && value.tabRef.trim().length > 0
    && (value.url === undefined || typeof value.url === 'string');
