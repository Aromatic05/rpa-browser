import type {EntityRuleConfig} from '@rpa/shared/config';
import type {AnalysisDiagnostic} from '@rpa/snapshot/model';
import type {ControlSnapshot} from '@rpa/snapshot/control';
import type {FormSnapshot} from '@rpa/snapshot/form';
import type {TableSnapshot} from '@rpa/snapshot/table';
import type {SemanticBindings, SemanticSuggestions} from '@rpa/script/binding';
import type {StepEntityRulesControl} from '@rpa/script/entity';
import type {EntityRuleQueryBinding, EntityRuleQueryDomain} from '@rpa/script/query';
import type {
    EntityRuleAnnotationBinding,
    EntityRuleExportResolution,
    WorkflowEntityRules,
} from '../workflow';

export type EntityRulesAvailability = 'ready';

export type WorkspaceEntityRulesProvider = {
    availability: EntityRulesAvailability;
    workflowName: string;
    listProfiles: () => string[];
    getProfile: (profileName: string) => WorkflowEntityRules | null;
    resolveExports: (profileName: string) => EntityRuleExportResolution;
};

export type EntityRuleProfileDomain = EntityRuleQueryDomain;

export type EntityRuleComponentSnapshots = {
    control?: ControlSnapshot;
    form?: FormSnapshot;
    table?: TableSnapshot;
};

export type EntityRuleRuntimeBinding = EntityRuleQueryBinding & {
    annotation?: EntityRuleAnnotationBinding;
};

export type EntityRuleProfileMatchResult = {
    profileName: string;
    domain: EntityRuleProfileDomain;
    bindings: Readonly<Record<string, EntityRuleRuntimeBinding>>;
    semanticBindings: SemanticBindings;
    semanticSuggestions: SemanticSuggestions;
    diagnostics: readonly AnalysisDiagnostic[];
    ok: boolean;
};

export type EntityRulesExecutionResult = {
    status: 'disabled' | 'ready' | 'unavailable' | 'invalid';
    selection: 'disabled' | 'auto' | 'explicit';
    selectedProfiles: string[];
    strict: boolean;
    profiles: Readonly<Record<string, EntityRuleProfileMatchResult>>;
    diagnostics: readonly AnalysisDiagnostic[];
    ok: boolean;
};

export type ExecuteEntityRulesInput = {
    control?: StepEntityRulesControl;
    config: EntityRuleConfig;
    provider?: WorkspaceEntityRulesProvider | null;
    snapshots: EntityRuleComponentSnapshots;
    pageUrl?: string;
};
