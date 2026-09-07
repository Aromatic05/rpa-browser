import type { Locator } from 'playwright';

const HIGHLIGHT_SCRIPT = `(element, ms) => {
    const el = element instanceof Element ? element : null;
    if (!el) {
        throw new Error('highlight target is not an element');
    }
    const doc = el.ownerDocument || document;
    const win = doc.defaultView || window;
    const cornerClass = 'rpa-highlight-corner';
    const size = 16;
    const thickness = 3;
    const gap = 2;
    const color = '#ff7a00';
    const zIndex = 2147483000;
    const style = doc.createElement('style');
    const corners = [];
    let settled = false;
    let timer = null;
    let detachTimer = null;
    let rafId = null;

    const setBorder = (corner, side, active) => {
        const value = thickness + 'px solid ' + (active ? color : 'transparent');
        if (side === 'top') { corner.style.borderTop = value; }
        if (side === 'right') { corner.style.borderRight = value; }
        if (side === 'bottom') { corner.style.borderBottom = value; }
        if (side === 'left') { corner.style.borderLeft = value; }
    };
    const position = (corner, left, top) => {
        corner.style.left = left + 'px';
        corner.style.top = top + 'px';
    };
    const apply = () => {
        if (settled || !el.isConnected) { return; }
        const rect = el.getBoundingClientRect();
        position(corners[0], rect.left - gap - size, rect.top - gap - size);
        position(corners[1], rect.left + rect.width + gap, rect.top - gap - size);
        position(corners[2], rect.left - gap - size, rect.top + rect.height + gap);
        position(corners[3], rect.left + rect.width + gap, rect.top + rect.height + gap);
    };
    const onScrollResize = () => {
        if (settled || rafId != null) { return; }
        rafId = win.requestAnimationFrame(() => {
            rafId = null;
            apply();
        });
    };
    const cleanup = () => {
        if (rafId != null) {
            win.cancelAnimationFrame(rafId);
            rafId = null;
        }
        win.removeEventListener('scroll', onScrollResize, true);
        win.removeEventListener('resize', onScrollResize, true);
        style.remove();
        for (const corner of corners) { corner.remove(); }
    };
    const finish = () => {
        if (settled) { return; }
        settled = true;
        win.clearTimeout(timer);
        win.clearInterval(detachTimer);
        cleanup();
        resolveFn();
    };
    const fail = (error) => {
        if (settled) { return; }
        settled = true;
        win.clearTimeout(timer);
        win.clearInterval(detachTimer);
        cleanup();
        rejectFn(error);
    };
    let resolveFn;
    let rejectFn;

    return new Promise((resolve, reject) => {
        resolveFn = resolve;
        rejectFn = reject;
        try {
            style.setAttribute('data-rpa-snapshot-ignore', '1');
            style.setAttribute('data-rpa-panel', 'rpa-highlight');
            style.textContent = '.' + cornerClass +
                '{position:fixed;box-sizing:border-box;width:' + size + 'px;height:' + size + 'px;' +
                'pointer-events:none;z-index:' + zIndex + ';}';

            const specs = [
                { top: true, right: false, bottom: false, left: true },
                { top: true, right: true, bottom: false, left: false },
                { top: false, right: false, bottom: true, left: true },
                { top: false, right: true, bottom: true, left: false },
            ];
            for (const spec of specs) {
                const corner = doc.createElement('div');
                corner.className = cornerClass;
                corner.setAttribute('data-rpa-snapshot-ignore', '1');
                corner.setAttribute('data-rpa-panel', 'rpa-highlight');
                corner.setAttribute('aria-hidden', 'true');
                corner.style.borderStyle = 'solid';
                corner.style.borderWidth = thickness + 'px';
                setBorder(corner, 'top', spec.top);
                setBorder(corner, 'right', spec.right);
                setBorder(corner, 'bottom', spec.bottom);
                setBorder(corner, 'left', spec.left);
                corners.push(corner);
            }

            const root = doc.body || doc.documentElement;
            (doc.head || root).appendChild(style);
            for (const corner of corners) { root.appendChild(corner); }

            apply();

            win.addEventListener('scroll', onScrollResize, true);
            win.addEventListener('resize', onScrollResize, true);

            const delay = Math.max(0, Math.floor(ms));
            timer = win.setTimeout(() => { finish(); }, delay);
            detachTimer = win.setInterval(() => {
                if (!el.isConnected) { finish(); }
            }, 120);
        } catch (error) {
            fail(error);
        }
    });
}`;

export const highlightElementFourCorners = async (
    locator: Locator,
    ms: number,
): Promise<void> => {
    await locator.evaluate(
        (element, { script, ms: delay }) => {
            const build = new Function(`return (${script})`) as () => (
                target: Element,
                durationMs: number,
            ) => Promise<void>;
            const run = build();
            return run(element, delay);
        },
        { script: HIGHLIGHT_SCRIPT, ms: Math.max(0, Math.floor(ms)) },
    );
};
