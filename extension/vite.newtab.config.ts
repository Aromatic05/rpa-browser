import {defineConfig} from 'vite';
import {resolve} from 'node:path';

/**
 * New Tab is an extension page and must be self-contained. The plain tsc emit
 * intentionally preserves module boundaries, but browser pages cannot resolve
 * npm bare specifiers from those modules, so bundle the runtime graph here.
 */
export default defineConfig({
    build: {
        target: 'es2022',
        lib: {
            entry: resolve(__dirname, 'src/start/newtab.ts'),
            formats: ['es'],
            fileName: () => 'newtab.js',
        },
        rollupOptions: {
            output: {
                entryFileNames: 'newtab.js',
                inlineDynamicImports: true,
            },
        },
        outDir: 'dist/start',
        emptyOutDir: false,
    },
});
