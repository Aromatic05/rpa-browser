import assert from 'node:assert/strict';
import test from 'node:test';
import {JSDOM} from 'jsdom';

import {renderMarkdownInto, stripModelThinkingTags} from '../markdown.js';
import {idleView, mount, openPanel, runningTask, runningView} from '../../shell/__tests__/harness';
import type {AgentTaskView} from '../../contracts/product';

const renderToHost = (markdown: string): {dom: JSDOM; host: HTMLElement} => {
    const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>');
    const host = dom.window.document.getElementById('host') as HTMLElement;
    renderMarkdownInto(host, markdown);
    return {dom, host};
};

test('renderMarkdownInto renders headings, paragraphs, line breaks, bold, inline code, fenced code, lists and tables', () => {
    const source = [
        '# Title **One**',
        '## Subtitle with `code`',
        '### Section Three',
        '',
        'First line with **bold** and `inline()` and **bold `inner`**.',
        'Second line in same paragraph.',
        '',
        '- Alpha item',
        '* Beta **item**',
        '',
        '1. Step one',
        '2. Step `two`',
        '',
        '```rpa',
        'let x = 1',
        '## not a heading',
        '```',
        '',
        '| Column A | Column B |',
        '| --- | :---: |',
        '| **Val 1** | `Val 2` |',
        '| Val 3 | Val 4 |',
    ].join('\n');

    const {host} = renderToHost(source);

    const h1 = host.querySelector('h1.rpa-md-h.rpa-md-h--1');
    const h2 = host.querySelector('h2.rpa-md-h.rpa-md-h--2');
    const h3 = host.querySelector('h3.rpa-md-h.rpa-md-h--3');
    assert.ok(h1, 'renders h1 heading');
    assert.equal(h1.querySelector('strong')?.textContent, 'One');
    assert.ok(h2, 'renders h2 heading');
    assert.equal(h2.querySelector('code.rpa-md-code')?.textContent, 'code');
    assert.equal(h3?.textContent, 'Section Three');

    const paragraph = host.querySelector('p.rpa-md-p');
    assert.ok(paragraph, 'renders paragraph');
    assert.ok(paragraph.querySelector('br'), 'renders soft line break');
    const strongs = Array.from(paragraph.querySelectorAll('strong')).map((node) => node.textContent);
    assert.deepEqual(strongs, ['bold', 'bold inner']);
    const inlineCodes = Array.from(paragraph.querySelectorAll('code.rpa-md-code')).map((node) => node.textContent);
    assert.deepEqual(inlineCodes, ['inline()', 'inner']);

    const ulItems = Array.from(host.querySelectorAll('ul.rpa-md-list > li')).map((node) => node.textContent);
    assert.deepEqual(ulItems, ['Alpha item', 'Beta item']);
    const olItems = Array.from(host.querySelectorAll('ol.rpa-md-list > li')).map((node) => node.textContent);
    assert.deepEqual(olItems, ['Step one', 'Step two']);

    const pre = host.querySelector('pre.rpa-md-pre');
    assert.ok(pre, 'renders fenced code block');
    assert.equal(pre.getAttribute('data-rpa-md-lang'), 'rpa');
    assert.equal(pre.querySelector('code')?.textContent, 'let x = 1\n## not a heading');

    const table = host.querySelector('.rpa-md-table-wrap > table.rpa-md-table');
    assert.ok(table, 'renders markdown table inside scrollable wrapper');
    assert.deepEqual(
        Array.from(table.querySelectorAll('thead th')).map((node) => node.textContent),
        ['Column A', 'Column B'],
    );
    assert.deepEqual(
        Array.from(table.querySelectorAll('tbody td')).map((node) => node.textContent),
        ['Val 1', 'Val 2', 'Val 3', 'Val 4'],
    );
    assert.equal(table.querySelector('tbody strong')?.textContent, 'Val 1');
    assert.equal(table.querySelector('tbody code.rpa-md-code')?.textContent, 'Val 2');
});

test('renderMarkdownInto is structurally XSS-safe and keeps raw HTML as literal text', () => {
    const payload = [
        '<script>window.__xss = 1</script>',
        '',
        '**<img src=x onerror=alert(1)>** and `<svg onload=alert(1)>`',
        '',
        '| <script>evil()</script> | Safe |',
        '| --- | --- |',
        '| <a href="javascript:alert(1)">link</a> | ok |',
    ].join('\n');

    const {host} = renderToHost(payload);

    assert.equal(host.querySelector('script'), null, 'must never create script elements');
    assert.equal(host.querySelector('img'), null, 'must never create img elements');
    assert.equal(host.querySelector('svg'), null, 'must never create svg elements');
    assert.equal(host.querySelector('a'), null, 'must never create anchor elements');
    const text = host.textContent;
    assert.match(text, /<script>window\.__xss = 1<\/script>/u);
    assert.match(text, /<img src=x onerror=alert\(1\)>/u);
    assert.match(text, /<svg onload=alert\(1\)>/u);
    assert.match(text, /<a href="javascript:alert\(1\)">link<\/a>/u);
});

test('renderMarkdownInto degrades gracefully for unclosed streaming tokens', () => {
    const {host} = renderToHost('Streaming **bold without end and `code\n\n```ts\nconst x = 1;');
    assert.equal(host.querySelector('strong'), null);
    assert.equal(host.querySelector('code.rpa-md-code'), null);
    assert.equal(host.querySelector('pre.rpa-md-pre > code')?.textContent, 'const x = 1;');
    assert.match(host.textContent, /Streaming \*\*bold without end and `code/u);
});

test('Chat renders assistant messages as safe Markdown while keeping user messages as plain text', () => {
    const task: AgentTaskView = runningTask({
        timeline: [
            {kind: 'task_created', summary: '## User **literal** `prompt` <script>nope</script>', at: 1000},
            {kind: 'assistant_output', text: '## Summary\n\nFilled **Order** with `42` and <script>x</script>.', at: 1500},
        ],
    });
    const fixture = mount({...idleView(), ...runningView(task)});
    try {
        openPanel(fixture);
        const userText = fixture.shadow.querySelector('.rpa-chat-block--user .rpa-chat-text') as HTMLElement;
        assert.ok(userText, 'user block rendered');
        assert.equal(userText.querySelector('h2'), null, 'user message must not parse markdown headings');
        assert.equal(userText.querySelector('strong'), null, 'user message must not parse markdown bold');
        assert.equal(userText.querySelector('script'), null);
        assert.equal(userText.textContent, '## User **literal** `prompt` <script>nope</script>');

        const assistantText = fixture.shadow.querySelector('.rpa-chat-block--assistant .rpa-chat-text') as HTMLElement;
        assert.ok(assistantText, 'assistant block rendered');
        assert.equal(assistantText.querySelector('h2.rpa-md-h')?.textContent, 'Summary');
        assert.equal(assistantText.querySelector('strong')?.textContent, 'Order');
        assert.equal(assistantText.querySelector('code.rpa-md-code')?.textContent, '42');
        assert.equal(assistantText.querySelector('script'), null, 'assistant markdown must never inject scripts');
        assert.match(assistantText.textContent, /<script>x<\/script>/u);
    } finally {
        fixture.cleanup();
    }
});

test('stripModelThinkingTags removes thinking/think blocks (case-insensitive) while preserving fenced and inline code', () => {
    const untouched = '  Plain prose without thinking tags.\n\n\nKeep exact spacing.';
    assert.equal(stripModelThinkingTags(untouched), untouched);

    const leaked = [
        '<thinking>Now stage 2: select hilo and check prices...</thinking>',
        'Sorted the catalog by price high to low.',
        '<THINK>',
        '```js',
        'const internal = true;',
        '```',
        '</THINK>',
        'Done!',
    ].join('\n');
    assert.equal(
        stripModelThinkingTags(leaked),
        'Sorted the catalog by price high to low.\nDone!',
    );

    const withCode = [
        'Use `<thinking>example</thinking>` in prompts, or a fenced block:',
        '',
        '```xml',
        '<thinking>keep inside fenced code</thinking>',
        '<think>also keep inside fenced code</think>',
        '```',
        '',
        '<Thinking>strip outside fenced code</Thinking>',
        'Visible summary.',
    ].join('\n');
    assert.equal(
        stripModelThinkingTags(withCode),
        [
            'Use `<thinking>example</thinking>` in prompts, or a fenced block:',
            '',
            '```xml',
            '<thinking>keep inside fenced code</thinking>',
            '<think>also keep inside fenced code</think>',
            '```',
            '',
            'Visible summary.',
        ].join('\n'),
    );

    assert.equal(
        stripModelThinkingTags('Hello <think>quiet</think> world'),
        'Hello world',
    );
});

test('stripModelThinkingTags hides unclosed trailing thinking/think blocks only during streaming', () => {
    const partial = 'Step 1 finished.\n<thinking>Now checking the checkout button...';
    assert.equal(stripModelThinkingTags(partial, {streaming: true}), 'Step 1 finished.');
    assert.equal(stripModelThinkingTags(partial, {streaming: false}), partial);
    assert.equal(stripModelThinkingTags('<THINK>internal thoughts...', {streaming: true}), '');

    const streamingFence = '```xml\n<thinking>literal code still streaming';
    assert.equal(stripModelThinkingTags(streamingFence, {streaming: true}), streamingFence);
});

test('Chat timeline projection strips leaked thinking tags in assistant output', () => {
    const task: AgentTaskView = runningTask({
        status: 'running',
        timeline: [
            {kind: 'task_created', summary: 'Sort products', at: 1000},
            {kind: 'assistant_output', text: '<thinking>stage 2: select hilo</thinking>\nSorted **High to Low**.\n<think>verifying next step', at: 1500},
        ],
    });
    const fixture = mount({...idleView(), ...runningView(task)});
    try {
        openPanel(fixture);
        const assistantText = fixture.shadow.querySelector('.rpa-chat-block--assistant .rpa-chat-text') as HTMLElement;
        assert.ok(assistantText, 'assistant block rendered');
        assert.equal(assistantText.querySelector('strong')?.textContent, 'High to Low');
        assert.equal(assistantText.textContent.includes('stage 2'), false);
        assert.equal(assistantText.textContent.includes('verifying next step'), false);
        assert.equal(assistantText.textContent.includes('<thinking>'), false);
    } finally {
        fixture.cleanup();
    }
});
