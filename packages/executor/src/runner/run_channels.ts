import type {StepUnion} from '@rpa/script/steps';
import type {
    ResultPipe,
    RunSignal,
    SignalChannel,
    StepResult,
    StepsQueue,
} from './run_steps_types';

const queueWaiters = new WeakMap<StepsQueue, Set<() => void>>();
const signalWaiters = new WeakMap<SignalChannel, Set<() => void>>();

const getWaiters = <T extends object>(map: WeakMap<T, Set<() => void>>, key: T): Set<() => void> => {
    const existing = map.get(key);
    if (existing) {return existing;}
    const created = new Set<() => void>();
    map.set(key, created);
    return created;
};

const notifyAll = (waiters: Set<() => void>): void => {
    for (const wake of waiters) {wake();}
    waiters.clear();
};

export const waitForRunInput = (queue: StepsQueue, signalChannel: SignalChannel): Promise<void> =>
    new Promise<void>((resolve) => {
        getWaiters(queueWaiters, queue).add(resolve);
        getWaiters(signalWaiters, signalChannel).add(resolve);
    });

export const createStepsQueue = (steps: StepUnion[] = [], opts?: {closed?: boolean}): StepsQueue => ({
    items: [...steps],
    cursor: 0,
    closed: opts?.closed === true,
});

export const enqueueSteps = (queue: StepsQueue, steps: StepUnion[]): void => {
    if (queue.closed) {throw new Error('steps queue is closed');}
    if (steps.length === 0) {return;}
    queue.items.push(...steps);
    notifyAll(getWaiters(queueWaiters, queue));
};

export const closeStepsQueue = (queue: StepsQueue): void => {
    queue.closed = true;
    notifyAll(getWaiters(queueWaiters, queue));
};

export const createResultPipe = (): ResultPipe => ({items: [], waiters: new Set(), closed: false});

export const closeResultPipe = (pipe: ResultPipe): void => {
    pipe.closed = true;
    const waiters = [...pipe.waiters];
    pipe.waiters.clear();
    for (const wake of waiters) {wake();}
};

export const readResultPipe = (
    pipe: ResultPipe,
    cursor = 0,
    limit = 100,
): {items: StepResult[]; nextCursor: number} => {
    const start = cursor >= 0 ? cursor : 0;
    const max = limit > 0 ? limit : 100;
    const items = pipe.items.slice(start, start + max);
    return {items, nextCursor: start + items.length};
};

export const pushResultPipe = (pipe: ResultPipe, result: StepResult): void => {
    pipe.items.push(result);
    const waiters = [...pipe.waiters];
    pipe.waiters.clear();
    for (const wake of waiters) {wake();}
};

export const waitForResultPipe = async (pipe: ResultPipe): Promise<void> => {
    if (pipe.closed) {return;}
    await new Promise<void>((resolve) => {
        pipe.waiters.add(resolve);
    });
};

export const createSignalChannel = (): SignalChannel => ({items: [], cursor: 0});

const signalPriority = (signal: RunSignal): number => {
    if (signal === 'halt') {return 100;}
    if (signal === 'flush') {return 80;}
    if (signal === 'suspend') {return 60;}
    if (signal === 'continue') {return 40;}
    return 10;
};

export const sendSignal = (signalChannel: SignalChannel, signal: RunSignal): void => {
    const event = {signal, ts: Date.now(), priority: signalPriority(signal)};
    const unreadStart = signalChannel.cursor;
    let insertAt = signalChannel.items.length;
    for (let index = unreadStart; index < signalChannel.items.length; index += 1) {
        const current = signalChannel.items[index];
        if (event.priority > current.priority || (event.priority === current.priority && event.ts < current.ts)) {
            insertAt = index;
            break;
        }
    }
    signalChannel.items.splice(insertAt, 0, event);
    notifyAll(getWaiters(signalWaiters, signalChannel));
};
