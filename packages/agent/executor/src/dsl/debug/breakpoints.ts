import type {ComputeExpr, ComputeOp} from '@rpa/script/compute';
import {evaluateComputeExpression} from '@rpa/script/compute';
import {parseComputeExpression} from '@rpa/script/syntax';
import type {DslBeforeStatementEvent, DslBreakpoint, DslScopeSnapshot} from './contracts';

const BOOLEAN_COMPUTE_OPS = new Set<ComputeOp>(['exists', 'eq', 'not', 'and', 'or']);

export type CompiledDslBreakpoint = Readonly<{
    line: number;
    condition?: Readonly<{
        source: string;
        expression: ComputeExpr;
    }>;
}>;

export const compileDslBreakpoint = (breakpoint: DslBreakpoint): CompiledDslBreakpoint => {
    if (!Number.isInteger(breakpoint.line) || breakpoint.line < 1) {
        throw new Error('DSL breakpoint line must be a positive integer');
    }
    const condition = breakpoint.condition?.trim();
    if (!condition) {return Object.freeze({line: breakpoint.line});}
    const expression = parseComputeExpression(condition);
    if (!BOOLEAN_COMPUTE_OPS.has(expression.op)) {
        throw new Error(`DSL breakpoint condition must return boolean, got ${expression.op}`);
    }
    return Object.freeze({
        line: breakpoint.line,
        condition: Object.freeze({source: condition, expression}),
    });
};

export const compileDslBreakpoints = (
    breakpoints: readonly DslBreakpoint[],
): readonly CompiledDslBreakpoint[] => Object.freeze(breakpoints.map(compileDslBreakpoint));

const breakpointScope = (scope: DslScopeSnapshot) => ({
    input: scope.input,
    vars: scope.vars,
    local: scope.vars,
    output: scope.output,
    ...(scope.failure === undefined ? {} : {failure: scope.failure}),
});

export const matchesDslBreakpoint = (
    breakpoint: CompiledDslBreakpoint,
    event: DslBeforeStatementEvent,
): boolean => {
    if (event.location.programId !== 'main') {return false;}
    if (event.location.source?.line !== breakpoint.line) {return false;}
    if (!breakpoint.condition) {return true;}
    return evaluateComputeExpression(breakpoint.condition.expression, breakpointScope(event.scope)) === true;
};
