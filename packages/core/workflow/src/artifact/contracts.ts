import type {WorkflowCheckpoint} from './checkpoint';
import type {WorkflowDsl} from './dsl';
import type {WorkflowEntityRules} from './entity_rules';
import type {WorkflowRecording} from './recording';

export type WorkflowArtifactKind = 'recording' | 'checkpoint' | 'dsl' | 'entity_rules';

export type WorkflowArtifact = WorkflowRecording | WorkflowCheckpoint | WorkflowDsl | WorkflowEntityRules;
