import {defineConfig} from 'vite';
import {resolve} from 'node:path';

/** Bundle the browser Language Service so Chrome never sees the bare
 * `web-tree-sitter` package specifier emitted by the plain tsc pass. */
export default defineConfig({
    build: {
        target: 'es2022',
        lib: {
            entry: resolve(__dirname, '../../packages/workbench-script/src/browserLanguageService.ts'),
            formats: ['es'],
            fileName: () => 'browserLanguageService.js',
        },
        rollupOptions: {
            output: {
                entryFileNames: 'browserLanguageService.js',
                inlineDynamicImports: true,
            },
        },
        outDir: 'dist/product/language',
        emptyOutDir: false,
    },
});
