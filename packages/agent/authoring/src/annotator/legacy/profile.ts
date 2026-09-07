import type {AnnotatorDraft} from '@rpa/shared/annotator';
import type {WorkflowEntityRules} from '@rpa/workflow/artifact';
import type {Workflow} from '@rpa/workflow/storage';

export const findProfileByName = (
    workflow: Workflow,
    requestedName: string,
): WorkflowEntityRules | undefined => {
    const found = workflow.get(requestedName, {kind: 'entity_rules'});
    return found?.kind === 'entity_rules' ? found : undefined;
};

export const findMatchingProfiles = (
    workflow: Workflow,
    pageUrl: string,
): WorkflowEntityRules[] => {
    const matches: WorkflowEntityRules[] = [];
    for (const item of workflow.list({kind: 'entity_rules'})) {
        const found = workflow.get(item.name, {kind: 'entity_rules'});
        if (found?.kind !== 'entity_rules') {continue;}
        if (!found.page?.urlPattern) {
            matches.push(found);
            continue;
        }
        try {
            if (new RegExp(found.page.urlPattern).test(pageUrl)) {matches.push(found);}
        } catch {
            continue;
        }
    }
    return matches;
};

export const profileDisplayName = (profile: WorkflowEntityRules): string => {
    const root = profile.annotation.bindings.find((binding) =>
        typeof binding.businessTag === 'string') ?? profile.annotation.bindings[0];
    return readString(root?.displayName)
        ?? readString(root?.businessName)
        ?? profile.name;
};
export const suggestProfileName = (
    workflow: Workflow,
    pageUrl: string,
): string => {
    let suffix = 'rule';
    try {
        const url = new URL(pageUrl);
        suffix = `${url.hostname}${url.pathname}`
            .replace(/[^a-z0-9]+/gi, '-')
            .replace(/^-|-$/g, '')
            .toLowerCase() || 'rule';
    } catch {
        // Keep the stable fallback.
    }
    const base = `page-${suffix}`;
    const existing = new Set(workflow.list({kind: 'entity_rules'}).map((item) => item.name));
    if (!existing.has(base)) {return base;}
    let index = 2;
    while (existing.has(`${base}-${index}`)) {index += 1;}
    return `${base}-${index}`;
};


export const profileToDraft = (profile: WorkflowEntityRules): AnnotatorDraft => ({
    profileName: profile.name,
    page: profile.page ? structuredClone(profile.page) : undefined,
    match: structuredClone(profile.match),
    annotation: structuredClone(profile.annotation),
});

const readString = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() ? value.trim() : undefined;
