import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

export type ResolveLauncherDataRootOptions = Readonly<{
    platform?: NodeJS.Platform;
    env?: Readonly<Record<string, string | undefined>>;
    homedir?: string;
}>;

const nonEmpty = (value: string | undefined): string | undefined => {
    const trimmed = value?.trim();
    return trimmed && trimmed.length > 0 ? trimmed : undefined;
};

/**
 * Resolve the OS-standard per-user data directory for product (`pnpm start`)
 * runs. Mirrors `@rpa/shared/config` without importing domain packages into
 * `app/launcher`.
 */
export const resolveProductDataRoot = (options: ResolveLauncherDataRootOptions = {}): string => {
    const env = options.env ?? process.env;
    const explicit = nonEmpty(env.RPA_DATA_ROOT);
    if (explicit) {return path.resolve(explicit);}
    const platform = options.platform ?? process.platform;
    const home = options.homedir ?? os.homedir();
    const pathImpl = platform === 'win32' ? path.win32 : path.posix;
    if (platform === 'win32') {
        const localAppData = nonEmpty(env.LOCALAPPDATA) ?? pathImpl.join(home, 'AppData', 'Local');
        return pathImpl.join(localAppData, 'RPABrowser');
    }
    if (platform === 'darwin') {
        return pathImpl.join(home, 'Library', 'Application Support', 'RPABrowser');
    }
    const xdgDataHome = nonEmpty(env.XDG_DATA_HOME) ?? pathImpl.join(home, '.local', 'share');
    return pathImpl.join(xdgDataHome, 'rpa-browser');
};

/**
 * Resolve the repo-isolated data directory for development (`pnpm dev` /
 * `pnpm dev:cdp`) runs so local hacking never pollutes product user data.
 */
export const resolveDevDataRoot = (
    repoRoot: string,
    env: Readonly<Record<string, string | undefined>> = process.env,
): string => {
    const explicit = env.RPA_DATA_ROOT?.trim();
    return explicit ? path.resolve(explicit) : path.join(repoRoot, '.rpa-data', 'dev');
};
