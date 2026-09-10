import crypto from 'node:crypto';
import type { StepUnion } from '@rpa/script/steps';
import type { RecordingEnhancementMap } from '../types';
import type {RecordedTabRef} from '@rpa/workflow/artifact';
import type {
    RecordingManifest,
    RecordingState,
    RecordingTabManifest,
    SavedRecordingManifest,
    WorkspaceSavedSnapshot,
    WorkspaceSavedTab,
} from './contracts';
export type {
    RecordingManifest,
    RecordingTabManifest,
    SavedRecordingManifest,
    SavedRecordingTabManifest,
    WorkspaceSavedSnapshot,
    WorkspaceSavedTab,
} from './contracts';

export const createRecordedTabRef = (): RecordedTabRef =>
    `recorded-tab:${crypto.randomUUID()}` as RecordedTabRef;

export const ensureManifest = (
    recordingManifests: Map<string, RecordingManifest>,
    recordingToken: string,
    seed?: { workspaceName?: string; entryTabRef?: RecordedTabRef; entryUrl?: string },
): RecordingManifest => {
    let manifest = recordingManifests.get(recordingToken);
    if (!manifest) {
        manifest = {
            recordingToken,
            workspaceName: seed?.workspaceName,
            entryTabRef: seed?.entryTabRef,
            initialTabs: [],
            entryUrl: seed?.entryUrl,
            startedAt: Date.now(),
            tabs: [],
        };
        recordingManifests.set(recordingToken, manifest);
        return manifest;
    }
    if (!manifest.workspaceName && seed?.workspaceName) {manifest.workspaceName = seed.workspaceName;}
    if (!manifest.entryTabRef && seed?.entryTabRef) {manifest.entryTabRef = seed.entryTabRef;}
    if (!manifest.entryUrl && seed?.entryUrl) {manifest.entryUrl = seed.entryUrl;}
    return manifest;
};

export const ensureTabInManifest = (
    manifest: RecordingManifest,
    tabName: string,
    seed?: { tabRef?: RecordedTabRef; url?: string; at?: number },
): RecordingTabManifest => {
    const now = seed?.at || Date.now();
    let tab = manifest.tabs.find((item) => item.tabName === tabName);
    if (!tab) {
        const initial = manifest.initialTabs.find((item) => item.tabName === tabName);
        if (initial && seed?.tabRef && initial.tabRef !== seed.tabRef) {
            throw new Error(`recording tab identity conflict: ${tabName}`);
        }
        const tabRef = seed?.tabRef ?? initial?.tabRef ?? createRecordedTabRef();
        const firstUrl = seed?.url ?? initial?.url;
        tab = {
            tabName,
            tabRef,
            firstSeenUrl: firstUrl,
            lastSeenUrl: firstUrl,
            firstSeenAt: now,
            lastSeenAt: now,
        };
        manifest.tabs.push(tab);
        return tab;
    }
    if (seed?.tabRef && tab.tabRef !== seed.tabRef) {
        throw new Error(`recording tab identity conflict: ${tabName}`);
    }
    if (seed?.url) {
        if (!tab.firstSeenUrl) {tab.firstSeenUrl = seed.url;}
        tab.lastSeenUrl = seed.url;
    }
    tab.lastSeenAt = now;
    return tab;
};

export const attachTabToRecordingManifest = (
    state: RecordingState,
    workspaceName: string,
    tabName: string,
    seed?: { tabRef?: RecordedTabRef; url?: string; at?: number },
): void => {
    const recordingToken = state.workspaceUnsavedRecording.get(workspaceName) || `unsaved:${workspaceName}`;
    const manifest = ensureManifest(state.recordingManifests, recordingToken, { workspaceName });
    ensureTabInManifest(manifest, tabName, seed);
};

export const recordedTabRefForRuntimeTab = (
    state: RecordingState,
    workspaceName: string,
    tabName: string,
    seed?: {url?: string; at?: number},
): RecordedTabRef => {
    const recordingToken = state.workspaceUnsavedRecording.get(workspaceName) || `unsaved:${workspaceName}`;
    const manifest = ensureManifest(state.recordingManifests, recordingToken, {workspaceName});
    return ensureTabInManifest(manifest, tabName, seed).tabRef;
};

const sanitizeSavedManifest = (manifest?: RecordingManifest): SavedRecordingManifest | undefined => {
    if (!manifest) {return undefined;}
    return {
        ...manifest,
        tabs: manifest.tabs.map((tab) => ({
            tabRef: tab.tabRef,
            tabName: tab.tabName,
            firstSeenUrl: tab.firstSeenUrl,
            lastSeenUrl: tab.lastSeenUrl,
            firstSeenAt: tab.firstSeenAt,
            lastSeenAt: tab.lastSeenAt,
        })),
    };
};

const sanitizeSavedStep = (step: StepUnion): StepUnion => {
    if (!step.meta) {return { ...step };}
    return {
        ...step,
        meta: { ...step.meta },
    };
};

export const saveWorkspaceSnapshot = (
    workspaceSnapshots: Map<string, WorkspaceSavedSnapshot>,
    payload: {
        workspaceName: string;
        tabs: WorkspaceSavedTab[];
        recordingToken: string | null;
        steps: StepUnion[];
        manifest?: RecordingManifest;
        enrichments?: RecordingEnhancementMap;
    },
): WorkspaceSavedSnapshot => {
    const snapshot: WorkspaceSavedSnapshot = {
        workspaceName: payload.workspaceName,
        savedAt: Date.now(),
        tabs: payload.tabs.map((tab) => ({
            tabName: tab.tabName,
            url: tab.url,
            title: tab.title,
            active: tab.active,
        })),
        recording: {
            recordingToken: payload.recordingToken,
            manifest: sanitizeSavedManifest(payload.manifest),
            steps: payload.steps.map(sanitizeSavedStep),
            enrichments: payload.enrichments,
        },
    };
    workspaceSnapshots.set(payload.workspaceName, snapshot);
    return snapshot;
};

export const getWorkspaceSnapshot = (workspaceSnapshots: Map<string, WorkspaceSavedSnapshot>, workspaceName: string): WorkspaceSavedSnapshot | undefined => {
    return workspaceSnapshots.get(workspaceName);
};

export type WorkspaceRecordingSummary = {
    workspaceName: string;
    recordingToken: string;
    stepCount: number;
    entryUrl?: string;
    startedAt: number;
    updatedAt: number;
};

export const listWorkspaceRecordings = (workspaceSnapshots: Map<string, WorkspaceSavedSnapshot>): WorkspaceRecordingSummary[] => {
    const summaries: WorkspaceRecordingSummary[] = [];
    for (const snapshot of workspaceSnapshots.values()) {
        summaries.push({
            workspaceName: snapshot.workspaceName,
            recordingToken: snapshot.recording.recordingToken || snapshot.workspaceName,
            stepCount: snapshot.recording.steps.length,
            entryUrl: snapshot.recording.manifest?.entryUrl,
            startedAt: snapshot.recording.manifest?.startedAt || snapshot.savedAt,
            updatedAt: snapshot.savedAt,
        });
    }
    summaries.sort((a, b) => b.updatedAt - a.updatedAt);
    return summaries;
};
