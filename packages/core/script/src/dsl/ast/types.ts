import type {ComputeExpr} from '../../compute/types';
import type {EffectSemantics} from '../../effects/contracts';

export type DslProgram = {
    imports?: DslImport[];
    body: DslStmt[];
};

export type DslImport = {
    kind: 'entity_rules';
    profileName: string;
    alias: string;
} | {
    kind: 'resolves';
    bundleName: string;
    alias: string;
};

export type DslStmt = LetStmt | OutputStmt | EnsureStmt | ActStmt | ResolveActStmt | EntityActStmt | LinkedEntityActStmt | FormActStmt | TableActStmt | CheckpointStmt | IfStmt | ForStmt;

export type LetStmt = {
    kind: 'let';
    name: string;
    expr: DslExpr;
};

export type OutputStmt = { kind: 'output'; name: string; expr: DslExpr };

export type DslExpr = QueryExpr | PageQueryExpr | EntityQueryExpr | QuerySugarExpr | DslComputeExpr | RefExpr;

export type DslComputeExpr = {
    kind: 'compute';
    expr: ComputeExpr;
};

export type RefExpr = {
    kind: 'ref';
    ref: string;
};

export type EnsureStmt = {
    kind: 'ensure';
    condition: DslComputeExpr | RefExpr;
};

export type PageQueryField = 'info' | 'title' | 'url' | 'tab_id' | 'tabs';

export type PageQueryExpr = {
    kind: 'page_query';
    field: PageQueryField;
};

export type QueryExpr = {
    kind: 'query';
    op: 'entity' | 'entity.target';
    businessTag: string;
    payload: unknown;
    profileName?: string;
};

export type EntityReference = {
    kind: 'entity_ref';
    alias: string;
    entityKey: string;
    member: string;
    rowValue?: RefExpr;
};

export type ResolveReference = {
    kind: 'resolve_ref';
    alias: string;
    symbol: string;
    bundleName?: string;
};

export type EntityQueryExpr = {
    kind: 'entity_query';
    reference: EntityReference;
};

export type QuerySugarExpr =
    | {
          kind: 'querySugar';
          target: 'table';
          businessTag: string;
          op: 'currentRows' | 'rowCount' | 'hasNextPage' | 'nextPageTarget';
      }
    | {
          kind: 'querySugar';
          target: 'form';
          businessTag: string;
          op: 'fields' | 'actions';
      };

export type ActStmt = {
    kind: 'act';
    action: 'fill' | 'click' | 'type' | 'select' | 'set_checked' | 'wait' | 'snapshot';
    target?: RefExpr;
    value?: RefExpr;
    durationMs?: number;
    profileName?: string;
};

export type EntityActStmt = {
    kind: 'entity_act';
    action: 'fill' | 'click' | 'type' | 'select' | 'set_checked';
    target: EntityReference;
    value?: RefExpr;
};

export type ResolveActStmt = {
    kind: 'resolve_act';
    action: 'fill' | 'click' | 'type' | 'select' | 'set_checked';
    target: ResolveReference;
    value?: RefExpr;
    resolveId?: string;
};

export type LinkedEntityActStmt = {
    kind: 'linked_entity_act';
    action: 'fill' | 'click' | 'type' | 'select' | 'set_checked';
    targetQuery: QueryExpr;
    value?: RefExpr;
    effect?: EffectSemantics;
};

export type FormActStmt = {
    kind: 'form_act';
    action: 'fill' | 'click';
    businessTag: string;
    target:
        | {
              kind: 'field';
              fieldKey: string;
          }
        | {
              kind: 'action';
              actionIntent: string;
          };
    value?: RefExpr;
};

export type TableActStmt = {
    kind: 'table_act';
    action: 'fill' | 'click';
    businessTag: string;
    target:
        | {
              kind: 'filter';
              fieldKey: string;
          }
        | {
              kind: 'action';
              actionIntent: string;
          };
    value?: RefExpr;
};

export type CheckpointStmt = {
    kind: 'checkpoint';
    id: string;
    input?: Record<string, DslExpr>;
    bind?: string;
};

export type IfStmt = {
    kind: 'if';
    condition: DslExpr;
    then: DslStmt[];
    else?: DslStmt[];
};

export type ForStmt = {
    kind: 'for';
    item: string;
    iterable: DslExpr;
    body: DslStmt[];
};
