import crypto from 'node:crypto';
import type {RecordingState} from './recording';
import {appendWorkspaceRecordingStep, getWorkspaceUnsavedToken} from './recording';
import type {StepUnion} from '@rpa/script/steps';
import {recordedTabRefForRuntimeTab} from './pipeline/manifest';

type TabLifecycleInput = {
    workspaceName: string;
    tabName: string;
    urlAtRecord?: string;
    at?: number;
    navDedupeWindowMs: number;
};

type FirstPageUrlInput = TabLifecycleInput & {
    url: string;
};

const getRecordedSteps = (state: RecordingState, workspaceName: string): StepUnion[] => {
    const token = getWorkspaceUnsavedToken(state, workspaceName);
    return state.recordings.get(token) || [];
};

const isSameTab = (step: StepUnion, tabRef: string): boolean => {
    const stepTabName = step.name === 'browser.create_tab'
        || step.name === 'browser.switch_tab'
        || step.name === 'browser.close_tab'
        ? step.args.tabName
        : undefined;
    const metaTabName = typeof step.meta?.tabName === 'string' ? step.meta.tabName : undefined;
    return stepTabName === tabRef || metaTabName === tabRef;
};

const isOrdinaryPageUrl = (url: string): boolean =>
    url.startsWith('http://') || url.startsWith('https://');

const hasCreatedTab = (steps: StepUnion[], tabRef: string): boolean => {
    for (let i = steps.length - 1; i >= 0; i -= 1) {
        const step = steps[i];
        if (!isSameTab(step, tabRef)) {continue;}
        if (step.name === 'browser.close_tab') {return false;}
        if (step.name === 'browser.create_tab') {return true;}
    }
    return false;
};

const shouldSkipFirstPageGoto = (steps: StepUnion[], tabRef: string): boolean => {
    for (let i = steps.length - 1; i >= 0; i -= 1) {
        const step = steps[i];
        if (!isSameTab(step, tabRef)) {continue;}
        if (step.name === 'browser.close_tab') {return false;}
        if (step.name === 'browser.goto') {return true;}
        if (step.name === 'browser.create_tab') {return false;}
    }
    return false;
};

export const recordTabCreated = (state: RecordingState, input: TabLifecycleInput): {accepted: boolean} => {
    const ts = input.at ?? Date.now();
    const tabRef = recordedTabRefForRuntimeTab(state, input.workspaceName, input.tabName, {
        url: input.urlAtRecord,
        at: ts,
    });
    return appendWorkspaceRecordingStep(
        state,
        input.workspaceName,
        input.tabName,
        {
            id: crypto.randomUUID(),
            name: 'browser.create_tab',
            // Recorded lifecycle arguments carry logical identity only.
            args: {tabName: tabRef},
            meta: {
                source: 'record',
                ts,
                workspaceName: input.workspaceName,
            },
        },
        input.navDedupeWindowMs,
        {flushPendingFill: false, updateNavigateDedupe: false},
    );
};

export const recordFirstTabPageUrl = (state: RecordingState, input: FirstPageUrlInput): {accepted: boolean} => {
    if (!isOrdinaryPageUrl(input.url)) {return {accepted: false};}
    const tabRef = recordedTabRefForRuntimeTab(state, input.workspaceName, input.tabName, {
        url: input.url,
        at: input.at,
    });
    const steps = getRecordedSteps(state, input.workspaceName);
    if (!hasCreatedTab(steps, tabRef) || shouldSkipFirstPageGoto(steps, tabRef)) {
        return {accepted: false};
    }
    const ts = input.at ?? Date.now();
    return appendWorkspaceRecordingStep(
        state,
        input.workspaceName,
        input.tabName,
        {
            id: crypto.randomUUID(),
            name: 'browser.goto',
            args: {url: input.url},
            meta: {
                source: 'record',
                ts,
                workspaceName: input.workspaceName,
                urlAtRecord: input.url,
            },
        },
        input.navDedupeWindowMs,
        {flushPendingFill: false, updateNavigateDedupe: false},
    );
};

export const recordTabNavigation = (state: RecordingState, input: FirstPageUrlInput): {accepted: boolean} => {
    if (!isOrdinaryPageUrl(input.url)) {return {accepted: false};}
    const tabRef = recordedTabRefForRuntimeTab(state, input.workspaceName, input.tabName, {
        url: input.url,
        at: input.at,
    });
    const steps = getRecordedSteps(state, input.workspaceName);
    for (let i = steps.length - 1; i >= 0; i -= 1) {
        const step = steps[i];
        if (!isSameTab(step, tabRef)) {continue;}
        if (step.name === 'browser.close_tab') {return {accepted: false};}
        if (step.name === 'browser.create_tab') {break;}
        if (step.name === 'browser.switch_tab') {continue;}
        if (step.name === 'browser.goto') {
            if (step.args.url === input.url) {return {accepted: false};}
            break;
        }
    }
    const ts = input.at ?? Date.now();
    return appendWorkspaceRecordingStep(
        state,
        input.workspaceName,
        input.tabName,
        {
            id: crypto.randomUUID(),
            name: 'browser.goto',
            args: {url: input.url},
            meta: {
                source: 'record',
                ts,
                workspaceName: input.workspaceName,
                urlAtRecord: input.url,
            },
        },
        input.navDedupeWindowMs,
        {flushPendingFill: false, updateNavigateDedupe: false},
    );
};

export const recordTabActivated = (state: RecordingState, input: TabLifecycleInput): {accepted: boolean} => {
    const ts = input.at ?? Date.now();
    const tabRef = recordedTabRefForRuntimeTab(state, input.workspaceName, input.tabName, {
        url: input.urlAtRecord,
        at: ts,
    });
    return appendWorkspaceRecordingStep(
        state,
        input.workspaceName,
        input.tabName,
        {
            id: crypto.randomUUID(),
            name: 'browser.switch_tab',
            args: {tabName: tabRef},
            meta: {
                source: 'record',
                ts,
                workspaceName: input.workspaceName,
            },
        },
        input.navDedupeWindowMs,
    );
};

export const recordTabClosed = (state: RecordingState, input: TabLifecycleInput): {accepted: boolean} => {
    const ts = input.at ?? Date.now();
    const tabRef = recordedTabRefForRuntimeTab(state, input.workspaceName, input.tabName, {
        url: input.urlAtRecord,
        at: ts,
    });
    return appendWorkspaceRecordingStep(
        state,
        input.workspaceName,
        input.tabName,
        {
            id: crypto.randomUUID(),
            name: 'browser.close_tab',
            args: {tabName: tabRef},
            meta: {
                source: 'record',
                ts,
                workspaceName: input.workspaceName,
            },
        },
        input.navDedupeWindowMs,
    );
};
