import type {PageSnapshotSessionEntry} from '@rpa/executor/session';

export type WorldRevision = Readonly<{
    pageEpoch: string;
    captureRevision: number;
}>;

export type ObservedWorldRevision = Readonly<WorldRevision & {
    freshness: 'missing' | 'dirty' | 'navigation' | 'fresh';
}>;

export type WorldView = Readonly<{
    workspaceName: string;
    tabName: string;
    pageUrl: string;
    revision: WorldRevision;
    entry: PageSnapshotSessionEntry;
}>;

export type WorldViewDescriptor = Readonly<{
    workspaceName: string;
    tabName: string;
    pageUrl: string;
    revision: WorldRevision;
}>;

export type WorldViewSource = {
    pin: (input?: {tabName?: string}) => Promise<WorldView>;
};
