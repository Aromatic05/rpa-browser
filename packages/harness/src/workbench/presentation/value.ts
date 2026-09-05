import type {ActionSensitivity} from './contracts';

const DEFAULT_MAX_LENGTH = 64;
const PII_MASK = '••••';

const stringify = (value: unknown): string => {
    if (typeof value === 'string') {return value;}
    if (typeof value === 'number' || typeof value === 'boolean') {return String(value);}
    return '';
};

const bounded = (text: string, maxLength: number): string =>
    text.length <= maxLength ? text : `${text.slice(0, maxLength)}…`;

/**
 * Summarize PII: keep the first and last character, mask the middle. Always
 * bounded so a long value can never blow the product row.
 */
const maskPii = (text: string, maxLength: number): string => {
    if (text.length <= 2) {return PII_MASK;}
    return bounded(`${text.slice(0, 1)}${PII_MASK}${text.slice(-1)}`, maxLength);
};

/**
 * Present a raw value safely.
 * - `secret`: never rendered -> `undefined` (no value is projected).
 * - `pii`: partial/summarized (masked middle, bounded).
 * - `none`: ordinary scalar value allowed, bounded to `maxLength`.
 * Objects/arrays (raw tool arg/result blobs) are never safe: they return
 * `undefined` so selectors and payloads cannot leak into the projection.
 */
export const presentValue = (
    value: unknown,
    sensitivity: ActionSensitivity = 'none',
    maxLength: number = DEFAULT_MAX_LENGTH,
): string | undefined => {
    if (value === undefined || value === null) {return undefined;}
    if (sensitivity === 'secret') {return undefined;}
    const text = stringify(value);
    if (!text) {return undefined;}
    if (sensitivity === 'pii') {return maskPii(text, maxLength);}
    return bounded(text, maxLength);
};