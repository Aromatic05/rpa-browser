import {defineConfig} from 'vite';
import {resolve} from 'node:path';

/**
 * `entry/content.js` loads this file with dynamic import from an MV3 classic
 * content script. Bundle the entire product mount graph so Chrome never sees
 * bare npm specifiers (CodeMirror, Tree-sitter, etc.).
 */
export default defineConfig({
    build: {
        target: 'es2022',
        lib: {
            entry: resolve(__dirname, 'src/content/product_mount.ts'),
            formats: ['es'],
            fileName: () => 'product_mount.js',
        },
        rollupOptions: {
            output: {
                entryFileNames: 'product_mount.js',
                inlineDynamicImports: true,
            },
        },
        outDir: 'dist/content',
        emptyOutDir: false,
    },
});
