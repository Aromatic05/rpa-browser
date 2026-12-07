import { copyFile, mkdir, readFile, unlink, writeFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'node:module';
import vue from '@vitejs/plugin-vue';
import { build as viteBuild } from 'vite';
import {buildIdToManifestVersion} from '../../scripts/extension_version.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const distDir = path.join(root, 'dist');

/**
 * Rollup bundle passes. Each entry is built in isolation (its own vite.build
 * call) so no cross-entry shared chunks can appear at dist paths that are not
 * covered by manifest.web_accessible_resources.
 *
 * `tsc` runs before this script and emits the lazy ES module graph
 * (entry/content.js, shared/*.js, content/*.js, ...) that the classic content
 * script loads via dynamic import(); the bundles below overwrite the tsc emit
 * at the same paths where bare npm specifiers must not reach Chrome.
 */
const entries = [
    {
        entry: 'src/entry/sw.ts',
        fileName: 'sw.js',
        outDir: 'dist/entry',
    },
    {
        entry: 'src/product_ui.ts',
        fileName: 'product_ui.js',
        outDir: 'dist/product',
    },
    {
        entry: '../../packages/extension/workbench/src/editor/browserLanguageService.ts',
        fileName: 'browserLanguageService.js',
        outDir: 'dist/product/language',
    },
    {
        entry: 'src/content/product_mount_bundle.ts',
        fileName: 'product_mount.js',
        outDir: 'dist/content',
        plugins: [vue()],
    },
    {
        entry: 'src/content/panels/floating/mount.ts',
        fileName: 'floating_ui.js',
        outDir: 'dist/content',
        plugins: [vue()],
    },
    {
        entry: 'src/start/newtab.ts',
        fileName: 'newtab.js',
        outDir: 'dist/start',
    },
    {
        entry: 'src/annotator/main.ts',
        fileName: 'annotator.js',
        outDir: 'dist/annotator',
        plugins: [vue()],
        cssCodeSplit: false,
        assetFileNames: 'annotator.css',
    },
];

for (const target of entries) {
    await viteBuild({
        configFile: false,
        root,
        define: {
            'process.env.NODE_ENV': JSON.stringify('production'),
        },
        plugins: target.plugins ?? [],
        build: {
            target: 'es2022',
            cssCodeSplit: target.cssCodeSplit ?? true,
            lib: {
                entry: path.resolve(root, target.entry),
                formats: ['es'],
                fileName: () => target.fileName,
            },
            rollupOptions: {
                output: {
                    entryFileNames: target.fileName,
                    assetFileNames: target.assetFileNames ?? '[name][extname]',
                    inlineDynamicImports: true,
                },
            },
            outDir: target.outDir,
            emptyOutDir: false,
        },
    });
}

const buildId = (process.env.RPA_EXTENSION_BUILD_ID || '').trim() || `direct-${Date.now()}`;
const manifestVersion = buildIdToManifestVersion(buildId);

await mkdir(distDir, { recursive: true });
await mkdir(path.join(distDir, 'product'), { recursive: true });
const require = createRequire(import.meta.url);
await copyFile(require.resolve('exceljs/dist/exceljs.min.js'), path.join(distDir, 'product', 'exceljs.min.js'));
await copyFile(require.resolve('exceljs/LICENSE'), path.join(distDir, 'product', 'exceljs.LICENSE'));
const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
manifest.version = manifestVersion;
manifest.version_name = buildId;
await writeFile(path.join(distDir, 'manifest.json'), `${JSON.stringify(manifest, null, 4)}\n`, 'utf8');
await writeFile(
    path.join(distDir, 'rpa-build.json'),
    `${JSON.stringify({buildId, manifestVersion, builtAt: new Date().toISOString()}, null, 2)}\n`,
    'utf8',
);
await copyFile(path.join(root, 'newtab.html'), path.join(distDir, 'newtab.html'));

const productLanguageDir = path.join(distDir, 'product', 'language');
await mkdir(productLanguageDir, {recursive: true});
await copyFile(
    path.join(root, 'node_modules', 'web-tree-sitter', 'web-tree-sitter.wasm'),
    path.join(productLanguageDir, 'web-tree-sitter.wasm'),
);
await copyFile(
    path.join(root, '..', 'agent', 'tree-sitter-rpa-dsl', 'tree-sitter-rpa-dsl.wasm'),
    path.join(productLanguageDir, 'tree-sitter-rpa-dsl.wasm'),
);

const serviceWorkerPath = path.join(distDir, 'entry', 'sw.js');
const serviceWorker = await readFile(serviceWorkerPath, 'utf8');
await writeFile(serviceWorkerPath, `// rpa-extension-build:${buildId}\n${serviceWorker}`, 'utf8');


const annotatorDir = path.join(distDir, 'annotator');
const annotatorCssPath = path.join(annotatorDir, 'annotator.css');
const annotatorJsPath = path.join(annotatorDir, 'annotator.js');
const componentCss = await readFile(annotatorCssPath, 'utf8');
const annotatorJs = await readFile(annotatorJsPath, 'utf8');
await writeFile(
    annotatorJsPath,
    `globalThis.__rpaAnnotatorComponentCss = ${JSON.stringify(componentCss)};\n${annotatorJs}`,
);
await unlink(annotatorCssPath);
