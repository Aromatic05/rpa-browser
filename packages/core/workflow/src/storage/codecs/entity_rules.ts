import fs from 'node:fs';
import path from 'node:path';
import {
    importWorkflowEntityRules,
    requireEntityRuleProfileName,
    validateWorkflowEntityRules,
    type WorkflowEntityRules,
} from '../../artifact/entity_rules';
import {invalidWorkflowArtifact} from '../../artifact/error';
import {requireArtifactName} from '../../artifact/name';
import {listDirectories, readYamlFile, removePath, workflowArtifactPath, writeYamlFile} from '../fs';
import type {WorkflowCodec} from '../store';

const entityRuleDirectory = (workflowName: string, profileName: string): string =>
    workflowArtifactPath(workflowName, 'entity_rules', requireArtifactName(profileName, 'entity-rule profile name'));

export const createEntityRulesCodec = (workflowName: string): WorkflowCodec<WorkflowEntityRules> => ({
    kind: 'entity_rules',
    is: (value: unknown): value is WorkflowEntityRules => {
        try {validateWorkflowEntityRules(value); return true;} catch {return false;}
    },
    load: (name) => {
        const profileName = requireEntityRuleProfileName(name);
        const directory = entityRuleDirectory(workflowName, profileName);
        if (!fs.existsSync(directory)) {return null;}
        try {
            const page = readOptionalPage(path.join(directory, 'page.yaml'));
            return importWorkflowEntityRules({
                kind: 'entity_rules',
                name: profileName,
                page,
                match: readYamlFile(path.join(directory, 'match.yaml')),
                annotation: readYamlFile(path.join(directory, 'annotation.yaml')),
            });
        } catch (error) {
            throw invalidWorkflowArtifact('entity_rules', profileName, error);
        }
    },
    list: () => listDirectories(workflowArtifactPath(workflowName, 'entity_rules'))
        .filter((name) => {
            try {requireArtifactName(name, 'entity-rule profile name'); return true;} catch {return false;}
        })
        .map((name) => createEntityRulesCodec(workflowName).load(name))
        .filter((value): value is WorkflowEntityRules => value !== null),
    save: (value) => {
        const validated = validateWorkflowEntityRules(value);
        const directory = entityRuleDirectory(workflowName, validated.name);
        if (validated.page) {writeYamlFile(path.join(directory, 'page.yaml'), validated.page);}
        else {removePath(path.join(directory, 'page.yaml'));}
        writeYamlFile(path.join(directory, 'match.yaml'), validated.match);
        writeYamlFile(path.join(directory, 'annotation.yaml'), validated.annotation);
        return validated;
    },
    delete: (name) => {
        removePath(entityRuleDirectory(workflowName, requireEntityRuleProfileName(name)));
        return true;
    },
});

const readOptionalPage = (filePath: string): unknown => {
    try {return readYamlFile(filePath);}
    catch (error) {if (isMissingFile(error)) {return undefined;} throw error;}
};
const isMissingFile = (error: unknown): boolean =>
    typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
