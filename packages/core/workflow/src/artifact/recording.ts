import type {StepResolve, StepUnion} from '@rpa/script/steps';

declare const recordedTabRefBrand: unique symbol;
export type RecordedTabRef = string & {readonly [recordedTabRefBrand]: 'RecordedTabRef'};

export type WorkflowRecording = {
    kind: 'recording';
    name: string;
    recording: {
        version: 2;
        recordingName: string;
        workspaceName: string;
        entryUrl?: string;
        entryTabRef: RecordedTabRef;
        initialTabs: Array<{tabRef: RecordedTabRef; url: string; title: string; active: boolean}>;
        tabs: Array<{tabRef: RecordedTabRef; url?: string}>;
        stepTabRefs: Record<string, RecordedTabRef>;
        createdAt?: number;
        stepCount?: number;
    };
    steps: StepUnion[];
    stepResolves: Record<string, StepResolve>;
};
