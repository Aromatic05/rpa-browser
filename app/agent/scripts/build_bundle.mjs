import {build} from 'esbuild';

const [entryPoint, outfile] = process.argv.slice(2);
if (!entryPoint || !outfile) {
    throw new Error('Usage: node scripts/build_bundle.mjs <entryPoint> <outfile>');
}

const externalThirdParty = {
    name: 'external-third-party',
    setup(pluginBuild) {
        pluginBuild.onResolve({filter: /^[^./]/}, (args) => {
            if (args.path.startsWith('@rpa/')) {return null;}
            return {path: args.path, external: true};
        });
    },
};

await build({
    entryPoints: [entryPoint],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile,
    sourcemap: true,
    plugins: [externalThirdParty],
});
