export declare const runtimeTabIdBrand: unique symbol;

/** Process-local identity of one Workspace browser tab.
 *
 * This is not a persisted RecordedTabRef and not a Chromium/Page handle.
 * Wire protocols may still call this value `tabName` for compatibility, but
 * runtime code must carry the branded identity explicitly across domains.
 */
export type RuntimeTabId = string & {readonly [runtimeTabIdBrand]: 'RuntimeTabId'};

export const asRuntimeTabId = (value: string): RuntimeTabId => value as RuntimeTabId;
