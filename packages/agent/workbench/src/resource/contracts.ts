export type ResourceKind = 'procedure' | 'recovery' | 'page_knowledge';

export type ResourceDiagnostic = Readonly<{
    code: string;
    message: string;
    line?: number;
    column?: number;
}>;

export type ResourceEditCapability =
    | Readonly<{kind: 'dsl_source'}>
    | Readonly<{kind: 'teach_required'; reason: string}>
    | Readonly<{kind: 'annotate_required'; reason: string}>;

export type RecoveryResourceCondition =
    | Readonly<{kind: 'not_found'}>
    | Readonly<{kind: 'text_visible'; value: string}>
    | Readonly<{kind: 'url_includes'; value: string}>;

export type RecoveryResourceSemantics = Readonly<{
    errorState?: string;
    condition?: RecoveryResourceCondition;
    originalAction: 'any' | 'click' | 'fill' | 'select' | 'assert';
    retryOriginal: boolean;
}>;

export type ResourceDocumentBase = Readonly<{
    documentId: string;
    workflowName: string;
    kind: ResourceKind;
    name: string;
    persistedRevision: string;
    edit: ResourceEditCapability;
    dirty: boolean;
    diagnostics: readonly ResourceDiagnostic[];
    saveConflict: Readonly<{expectedRevision: string; actualRevision: string}> | null;
}>;

export type ProcedureResourceDocument = ResourceDocumentBase & Readonly<{
    kind: 'procedure' | 'recovery';
    title: string;
    draftSource?: string;
    inputs: readonly string[];
    outputs: readonly string[];
    recovery?: RecoveryResourceSemantics;
}>;

export type PageKnowledgeResourceDocument = ResourceDocumentBase & Readonly<{
    kind: 'page_knowledge';
    pageKind?: string;
    urlPattern?: string;
    ruleCount: number;
    bindingCount: number;
}>;

export type ResourceDocument = ProcedureResourceDocument | PageKnowledgeResourceDocument;

export type ResourceSaveResult =
    | Readonly<{ok: true; document: ResourceDocument}>
    | Readonly<{ok: false; code: 'ERR_RESOURCE_NOT_EDITABLE' | 'ERR_RESOURCE_INVALID' | 'ERR_RESOURCE_CONFLICT'; document: ResourceDocument}>;

export type ResourceRefactorChange =
    | Readonly<{
        change: 'updated';
        document: ResourceDocument;
    }>
    | Readonly<{
        change: 'external_change';
        documentId: string;
        resourceKind: ResourceKind;
        name: string;
        previousRevision: string;
        currentRevision: string;
    }>;

export type ResourceRenameResult =
    | Readonly<{
          ok: true;
          document: ResourceDocument;
          referencesChanged: number;
          artifactsChanged: number;
          changes: readonly ResourceRefactorChange[];
      }>
    | Readonly<{
          ok: false;
          code: 'ERR_RESOURCE_DIRTY' | 'ERR_RESOURCE_CONFLICT' | 'ERR_RESOURCE_INVALID';
          document: ResourceDocument;
      }>;

export type ResourceCloseResult =
    | Readonly<{ok: true}>
    | Readonly<{ok: false; code: 'ERR_RESOURCE_DIRTY'}>;
