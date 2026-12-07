import {execFileSync, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {chmod, copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const skipBuild = args.has('--skip-build');
const skipBrowser = args.has('--skip-browser');
const makeArchive = args.has('--archive');

const platform = process.platform;
const arch = process.arch;
const bundleName = `rpa-browser-${platform}-${arch}`;
const releaseRoot = path.join(root, 'dist', 'release');
const bundleDir = path.join(releaseRoot, bundleName);
const pnpmCommand = platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

const run = (command, commandArgs, options = {}) => {
    const result = spawnSync(command, commandArgs, {
        cwd: options.cwd ?? root,
        env: options.env ?? process.env,
        stdio: 'inherit',
        shell: options.shell ?? (platform === 'win32' && command.endsWith('.cmd')),
    });
    if (result.error) {throw result.error;}
    if (result.status !== 0) {
        throw new Error(`Command failed (${result.status}): ${command} ${commandArgs.join(' ')}`);
    }
};

if (!skipBuild) {
    console.log('[package:offline] Building product artifacts...');
    run(pnpmCommand, ['build:product']);
}

console.log(`[package:offline] Staging ${bundleName}...`);
await rm(bundleDir, {recursive: true, force: true});
await mkdir(path.join(bundleDir, 'bin'), {recursive: true});
await mkdir(path.join(bundleDir, 'app', 'agent', '.dist'), {recursive: true});
await mkdir(path.join(bundleDir, 'app', 'agent', '.runner-dist'), {recursive: true});
await mkdir(path.join(bundleDir, 'app', 'extension'), {recursive: true});
await mkdir(path.join(bundleDir, 'browsers'), {recursive: true});

// 1. Embed the exact Node binary used for this platform/arch.
const nodeFileName = platform === 'win32' ? 'node.exe' : 'node';
const bundledNodePath = path.join(bundleDir, 'bin', nodeFileName);
await copyFile(process.execPath, bundledNodePath);
if (platform !== 'win32') {await chmod(bundledNodePath, 0o755);}

// 2. Copy prebuilt Agent + Runner + Extension artifacts.
await cp(path.join(root, 'app', 'agent', '.dist'), path.join(bundleDir, 'app', 'agent', '.dist'), {recursive: true});
await cp(path.join(root, 'app', 'agent', '.runner-dist', 'plugin.mjs'), path.join(bundleDir, 'app', 'agent', '.runner-dist', 'plugin.mjs'));
await cp(path.join(root, 'app', 'extension', 'dist'), path.join(bundleDir, 'app', 'extension', 'dist'), {recursive: true});
await writeFile(
    path.join(bundleDir, 'app', 'agent', 'package.json'),
    `${JSON.stringify({name: 'rpa-agent-runtime', private: true, type: 'module'}, null, 2)}\n`,
    'utf8',
);

// 3. Deploy production-only third-party dependencies for Agent.
// pnpm 11's `deploy --legacy` runs an internal production install that overwrites
// the repository's `node_modules/.pnpm-workspace-state-v1.json` with
// `production: true, dev: false`, causing subsequent workspace pnpm commands to
// prompt to purge and reinstall `node_modules`. Preserve and restore workspace
// metadata files around `pnpm deploy` so packaging never pollutes the repo.
const workspaceMetadataFiles = [
    path.join(root, 'node_modules', '.pnpm-workspace-state-v1.json'),
    path.join(root, 'node_modules', '.modules.yaml'),
];
const metadataSnapshots = await Promise.all(
    workspaceMetadataFiles.map(async (filePath) => {
        try {
            return {filePath, content: await readFile(filePath)};
        } catch (error) {
            if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
                return {filePath, content: null};
            }
            throw error;
        }
    }),
);
const deployTmp = await mkdtemp(path.join(os.tmpdir(), 'rpa-deploy-'));
try {
    console.log('[package:offline] Deploying production node_modules...');
    run(pnpmCommand, ['--filter', './app/agent', '--prod', 'deploy', '--legacy', deployTmp]);
    await cp(path.join(deployTmp, 'node_modules'), path.join(bundleDir, 'app', 'agent', 'node_modules'), {
        recursive: true,
        verbatimSymlinks: true,
    });
} finally {
    await Promise.all(
        metadataSnapshots.map(async ({filePath, content}) => {
            if (content === null) {
                await rm(filePath, {force: true}).catch(() => undefined);
            } else {
                await writeFile(filePath, content);
            }
        }),
    );
    await rm(deployTmp, {recursive: true, force: true}).catch(() => undefined);
}

// 4. Install offline Playwright Chromium directly into <bundle>/browsers/.
// Full Chromium is required for `--load-extension` (`chromium.executablePath()`);
// skip `chromium_headless_shell` (`--no-shell`) to avoid shipping ~250 MB of unused binaries.
if (!skipBrowser) {
    console.log('[package:offline] Installing offline Chromium into bundle...');
    run(pnpmCommand, ['--filter', './app/agent', 'exec', 'playwright', 'install', 'chromium', '--no-shell'], {
        env: {
            ...process.env,
            PLAYWRIGHT_BROWSERS_PATH: path.join(bundleDir, 'browsers'),
        },
    });
}

// 5. Write self-contained zero-dependency production launcher.
const launcherSource = `import {spawn} from 'node:child_process';
import {mkdirSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import {fileURLToPath} from 'node:url';

const bundleRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const agentDir = path.join(bundleRoot, 'app', 'agent');
const agentEntry = path.join(agentDir, '.dist', 'agent.mjs');
const recorderPayload = path.join(agentDir, '.dist', 'resources', 'recording', 'payload.bundle.js');
const browsersDir = path.join(bundleRoot, 'browsers');

const resolveDataRoot = () => {
    const explicit = process.env.RPA_DATA_ROOT?.trim();
    if (explicit) {return path.resolve(explicit);}
    if (process.platform === 'win32') {
        const localAppData = process.env.LOCALAPPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Local');
        return path.join(localAppData, 'RPABrowser');
    }
    if (process.platform === 'darwin') {
        return path.join(os.homedir(), 'Library', 'Application Support', 'RPABrowser');
    }
    const xdgDataHome = process.env.XDG_DATA_HOME?.trim() || path.join(os.homedir(), '.local', 'share');
    return path.join(xdgDataHome, 'rpa-browser');
};

const dataRoot = resolveDataRoot();
mkdirSync(dataRoot, {recursive: true});

const child = spawn(process.execPath, [agentEntry], {
    cwd: agentDir,
    env: {
        ...process.env,
        NODE_ENV: 'production',
        RPA_DATA_ROOT: dataRoot,
        RPA_EXTENSION_AUTO_RELOAD: 'false',
        RPA_REPOSITORY_ROOT: bundleRoot,
        RPA_RECORDER_PAYLOAD_BUNDLE: recorderPayload,
        PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH?.trim() || browsersDir,
    },
    stdio: 'inherit',
});

const forward = (signal) => {
    if (child.exitCode === null && child.signalCode === null) {
        try {child.kill(signal);} catch { /* already exited */ }
    }
};

process.on('SIGINT', () => forward('SIGINT'));
process.on('SIGTERM', () => forward('SIGTERM'));

child.once('exit', (code, signal) => {
    if (signal) {process.exit(1);}
    process.exit(code ?? 0);
});
`;
await writeFile(path.join(bundleDir, 'app', 'launcher.mjs'), launcherSource, 'utf8');

// 6. Write platform-native entrypoints & README.txt.
if (platform === 'win32') {
    await writeFile(
        path.join(bundleDir, 'RPA Browser.cmd'),
        [
            '@echo off',
            'setlocal',
            'cd /d "%~dp0"',
            'echo Starting RPA Browser (offline edition)...',
            'echo Keep this window open while using RPA Browser. Press Ctrl+C to stop.',
            '"%~dp0bin\\node.exe" "%~dp0app\\launcher.mjs"',
            'if errorlevel 1 pause',
            '',
        ].join('\r\n'),
        'utf8',
    );
} else if (platform === 'darwin') {
    const commandScript = path.join(bundleDir, 'RPA Browser.command');
    await writeFile(
        commandScript,
        '#!/bin/sh\nDIR="$(cd "$(dirname "$0")" && pwd)"\nexec "$DIR/bin/node" "$DIR/app/launcher.mjs" "$@"\n',
        'utf8',
    );
    await chmod(commandScript, 0o755);

    // Also provide a minimal .app wrapper pointing to the sibling runtime.
    const appDir = path.join(bundleDir, 'RPA Browser.app', 'Contents');
    await mkdir(path.join(appDir, 'MacOS'), {recursive: true});
    const appExec = path.join(appDir, 'MacOS', 'rpa-browser');
    await writeFile(
        appExec,
        '#!/bin/sh\nBUNDLE_ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"\nexec "$BUNDLE_ROOT/bin/node" "$BUNDLE_ROOT/app/launcher.mjs"\n',
        'utf8',
    );
    await chmod(appExec, 0o755);
    await writeFile(
        path.join(appDir, 'Info.plist'),
        `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>RPA Browser</string>
  <key>CFBundleDisplayName</key><string>RPA Browser</string>
  <key>CFBundleIdentifier</key><string>dev.rpa-browser.app</string>
  <key>CFBundleVersion</key><string>0.1.0</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>CFBundleExecutable</key><string>rpa-browser</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
</dict>
</plist>
`,
        'utf8',
    );
} else {
    const linuxLauncher = path.join(bundleDir, 'rpa-browser');
    await writeFile(
        linuxLauncher,
        '#!/bin/sh\nDIR="$(cd "$(dirname "$0")" && pwd)"\nexec "$DIR/bin/node" "$DIR/app/launcher.mjs" "$@"\n',
        'utf8',
    );
    await chmod(linuxLauncher, 0o755);
}

await writeFile(
    path.join(bundleDir, 'README.txt'),
    [
        'RPA Browser (Offline Out-of-the-Box Edition)',
        '===========================================',
        '',
        '本压缩包已内置 Node.js 运行时、RPA Agent、浏览器扩展与受管 Chromium，无需安装 Node.js 或 pnpm。',
        '',
        '启动方式：',
        '- Windows: 双击 "RPA Browser.cmd"',
        '- macOS:   双击 "RPA Browser.app" 或 "RPA Browser.command"',
        '- Linux:   运行 ./rpa-browser',
        '',
        '用户数据（配置、密钥、浏览器 Profile、工作流、会话、日志）全部统一保存在系统应用数据目录，',
        '不会写入本程序目录（可通过环境变量 RPA_DATA_ROOT 自定义目录）：',
        '- Windows: %LOCALAPPDATA%\\RPABrowser',
        '- macOS:   ~/Library/Application Support/RPABrowser',
        '- Linux:   ~/.local/share/rpa-browser',
        '',
    ].join('\n'),
    'utf8',
);

console.log(`[package:offline] Bundle ready at: ${bundleDir}`);

if (makeArchive) {
    let archivePath;
    if (platform === 'win32') {
        archivePath = path.join(releaseRoot, `${bundleName}.zip`);
        await rm(archivePath, {force: true});
        execFileSync('powershell', [
            '-NoProfile',
            '-Command',
            `Compress-Archive -Path '${bundleDir}' -DestinationPath '${archivePath}' -Force`,
        ], {stdio: 'inherit'});
    } else {
        archivePath = path.join(releaseRoot, `${bundleName}.tar.gz`);
        await rm(archivePath, {force: true});
        execFileSync('tar', ['-czf', archivePath, '-C', releaseRoot, bundleName], {stdio: 'inherit'});
    }
    const digest = createHash('sha256').update(await readFile(archivePath)).digest('hex');
    await writeFile(`${archivePath}.sha256`, `${digest}  ${path.basename(archivePath)}\n`, 'utf8');
    console.log(`[package:offline] Archive created: ${archivePath} (sha256=${digest})`);
}
