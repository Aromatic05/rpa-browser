import type {ComputeEvalScope} from '@rpa/script/compute';
import type {QueryIRExecutionError} from '@rpa/executor/session';
import type {BrowserQueryResult} from '@rpa/executor/steps';
import type {ComputeExpr} from '@rpa/script/compute';
import type {QueryIR} from '@rpa/script/query';
import type {WorldViewDescriptor} from '../../worldview/contracts';

export type DebugQueryReadResult =
    | {ok: true; world: WorldViewDescriptor; result: BrowserQueryResult}
    | {ok: false; world: WorldViewDescriptor; error: QueryIRExecutionError};

export type DebugComputeResult =
    | {ok: true; world: WorldViewDescriptor; value: unknown}
    | {
        ok: false;
        world: WorldViewDescriptor;
        error: {code: 'ERR_BAD_ARGS'; message: string};
    };

export type DebugQuerySession = {
    readonly world: WorldViewDescriptor;
    query: (ir: QueryIR) => DebugQueryReadResult;
    compute: (expr: ComputeExpr, scope?: ComputeEvalScope) => DebugComputeResult;
};
