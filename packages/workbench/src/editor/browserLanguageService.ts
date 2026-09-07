import type {RpaLanguageService} from "../contracts/language";
import {createRpaLanguageService} from './rpaLanguageService.js';

type ChromeExtensionRuntime = Readonly<{getURL: (path: string) => string}>;

const extensionRuntime = (): ChromeExtensionRuntime =>
    (globalThis as unknown as {chrome: {runtime: ChromeExtensionRuntime}}).chrome.runtime;

let browserLanguageService: Promise<RpaLanguageService> | null = null;

/** Shared browser-side Language Service. The WASM assets are extension-owned
 * resources, so no network origin or page script participates in parsing. */
export const getBrowserRpaLanguageService = (): Promise<RpaLanguageService> => {
    const runtime = extensionRuntime();
    browserLanguageService ??= createRpaLanguageService({
        runtimeWasm: runtime.getURL('product/language/web-tree-sitter.wasm'),
        languageWasm: runtime.getURL('product/language/tree-sitter-rpa-dsl.wasm'),
    });
    return browserLanguageService;
};
