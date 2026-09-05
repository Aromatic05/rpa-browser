import type {SelectOptionControlKind} from '@rpa/snapshot/control';

export type SelectOptionKind = SelectOptionControlKind;

export const SELECT_OPTION_KINDS: ReadonlySet<SelectOptionKind> = new Set([
    'native_select',
    'radio_group',
    'checkbox_group',
    'custom_select',
]);
