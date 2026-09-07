import type {RpaLanguageService} from "@rpa/extension-contracts/language";
import {createRpaLanguageService} from './rpaLanguageService.js';

let browserLanguageService: Promise<RpaLanguageService> | null = null;

/** Shared browser-side Language Service. The WASM assets are extension-owned
 * resources, so no network origin or page script participates in parsing. */
export const getBrowserRpaLanguageService = (): Promise<RpaLanguageService> => {
    browserLanguageService ??= createRpaLanguageService({
        runtimeWasm: chrome.runtime.getURL('product/language/web-tree-sitter.wasm'),
        languageWasm: chrome.runtime.getURL('product/language/tree-sitter-rpa-dsl.wasm'),
    });
    return browserLanguageService;
};
