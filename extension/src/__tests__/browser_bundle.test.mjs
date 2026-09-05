import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

for (const relative of ['dist/content/product_mount.js', 'dist/start/newtab.js']) {
    const source = fs.readFileSync(path.join(root, relative), 'utf8');
    assert.equal(
        /(?:from\s*|import\s*\()\s*['"]@(?:codemirror|lezer)\//u.test(source),
        false,
        `${relative} must bundle browser npm dependencies instead of shipping bare specifiers`,
    );
}
