import type {StepResolve, StepUnion} from '@rpa/script/steps';

export type WorkflowRecording = {
    kind: 'recording';
    name: string;
    recording: {
        version: 1;
        recordingName: string;
        workspaceName: string;
        entryUrl?: string;
        activeTabRef: string;
        initialTabs: Array<{tabName: string; tabRef: string; url: string; title: string; active: boolean}>;
        tabs: Array<{tabName: string; url?: string}>;
        createdAt?: number;
        stepCount?: number;
    };
    steps: StepUnion[];
    stepResolves: Record<string, StepResolve>;
};
