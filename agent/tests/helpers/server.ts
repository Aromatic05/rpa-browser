import http from 'http';
import path from 'path';
import { promises as fs } from 'fs';

export const startFixtureServer = async () => {
    const fixturesDir = path.resolve(process.cwd(), 'tests/fixtures');
    const server = http.createServer(async (req, res) => {
        const url = new URL(req.url || '/', 'http://localhost');
        const pathname = url.pathname === '/' ? '/choices.html' : url.pathname;
        const filePath = path.join(fixturesDir, pathname);
        try {
            const data = await fs.readFile(filePath);
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end(data);
        } catch {
            res.writeHead(404);
            res.end('Not Found');
        }
    });

    await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => resolve());
    });
    // A failed test setup must not leave a referenced fixture listener that
    // keeps the Node test worker alive forever. The server is still fully
    // usable while tests hold it; unref only removes it as an exit blocker.
    server.unref();
    const address = server.address();
    if (typeof address === 'string' || !address) {
        throw new Error('Failed to start server');
    }
    const baseURL = `http://127.0.0.1:${address.port}`;
    return {
        server,
        baseURL,
        close: () =>
            new Promise<void>((resolve) => {
                const timer = setTimeout(() => {
                    server.closeAllConnections();
                    resolve();
                }, 2000);
                timer.unref();
                server.close(() => {
                    clearTimeout(timer);
                    resolve();
                });
                server.closeIdleConnections();
            }),
    };
};
