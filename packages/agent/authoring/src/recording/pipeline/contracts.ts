import type {Page} from 'playwright';
import type {StepEntityRulesControl} from '@rpa/script/entity';
import type {StepResolve, StepUnion} from '@rpa/script/steps';
import type {PageSnapshotCapture} from '@rpa/executor/session';
import type {RecorderEvent} from '../capture/recorder';
import type {RecordingEnhancementMap} from '../types';
import type {RecordedTabRef} from '@rpa/workflow/artifact';

export type RecordPageSnapshot = PageSnapshotCapture;

export type RecordingSnapshotPort = {
    markDirty: (page: Page, reason: 'interaction') => void;
    ensureFresh: (input: {
        workspaceName: string;
        page: Page;
        explicit?: boolean;
        entityRules?: StepEntityRulesControl;
    }) => Promise<RecordPageSnapshot>;
};

export type RecordingTabManifest = {
    tabName: string;
    tabRef: RecordedTabRef;
    firstSeenUrl?: string;
    lastSeenUrl?: string;
    firstSeenAt: number;
    lastSeenAt: number;
};

export type RecordingManifest = {
    recordingToken: string;
    workspaceName?: string;
    entryTabRef?: RecordedTabRef;
    entryUrl?: string;
    initialTabs: Array<{
        tabName: string;
        tabRef: RecordedTabRef;
        url: string;
        title: string;
        active: boolean;
    }>;
    startedAt: number;
    tabs: RecordingTabManifest[];
};

export type SavedRecordingTabManifest = RecordingTabManifest;
export type SavedRecordingManifest = Omit<RecordingManifest, 'tabs'> & {
    tabs: SavedRecordingTabManifest[];
};

export type WorkspaceSavedTab = {
    tabName: string;
    url: string;
    title: string;
    active: boolean;
};

export type WorkspaceSavedSnapshot = {
    workspaceName: string;
    savedAt: number;
    tabs: WorkspaceSavedTab[];
    recording: {
        recordingToken: string | null;
        manifest?: SavedRecordingManifest;
        steps: StepUnion[];
        enrichments?: RecordingEnhancementMap;
    };
};

export type PendingCheckboxGroupSession = {
    kind: 'checkbox_group';
    sessionKey: string;
    controlRootNodeId: string;
    controlRef: string;
    workspaceName: string;
    tabName: string;
    selector?: string;
    resolve?: StepResolve;
    values: string[];
    lastEvent: RecorderEvent;
    recordSeq: number;
    ts: number;
};

export type PendingCustomSelectSession = {
    kind: 'custom_select';
    source?: 'bound_trigger' | 'semantic_trigger';
    sessionKey: string;
    controlRootNodeId: string;
    controlRef: string;
    workspaceName: string;
    tabName: string;
    selector?: string;
    resolve?: StepResolve;
    triggerEvent: RecorderEvent;
    recordSeq: number;
    ts: number;
};

export type PendingChoiceSession = PendingCheckboxGroupSession | PendingCustomSelectSession;

export type PendingSuppressedClick = {
    tabName: string;
    selector: string;
    ts: number;
};

export type CheckpointRecordingSession = {
    token: string;
    previousToken: string;
    status: 'recording' | 'review';
    startedAt: number;
    kind: 'procedure' | 'recovery';
    profileName?: string;
    businessTag?: string;
    entityKind?: 'form' | 'table' | 'dialog' | 'list' | 'panel' | 'toolbar' | 'kv';
};

export type RecordingState = {
    recordingEnabled: Set<string>;
    recordings: Map<string, StepUnion[]>;
    recordingEnhancements: Map<string, RecordingEnhancementMap>;
    recordingManifests: Map<string, RecordingManifest>;
    workspaceUnsavedRecording: Map<string, string>;
    workspaceSnapshots: Map<string, WorkspaceSavedSnapshot>;
    recordSeq: Map<string, number>;
    lastNavigateTs: Map<string, number>;
    lastClickTs: Map<string, number>;
    lastScrollY: Map<string, number>;
    snapshotPort: RecordingSnapshotPort;
    pendingEnhancements: Map<string, Set<Promise<void>>>;
    replaying: Set<string>;
    replayCancel: Set<string>;
    pendingFillEvents: Map<string, Map<string, {event: RecorderEvent; tabName: string; recordSeq?: number}>>;
    pendingChoiceEvents: Map<string, Map<string, PendingChoiceSession>>;
    pendingSuppressedClicks: Map<string, PendingSuppressedClick[]>;
    checkpointRecordings: Map<string, CheckpointRecordingSession>;
    inFlightRecordEvents: Map<string, Set<Promise<unknown>>>;
};
