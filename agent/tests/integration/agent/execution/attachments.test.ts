import test from 'node:test';
import assert from 'node:assert/strict';
import {materializeAgentUserInput} from '../../../../src/agent/execution/attachments';

test('Agent attachment seam materializes text into user content and images into native Pi image input', () => {
    const input = materializeAgentUserInput({
        prompt: 'Inspect these inputs.',
        attachments: [
            {
                attachmentId: 'text-1',
                name: 'notes.txt',
                kind: 'text',
                mediaType: 'text/plain',
                size: 5,
                text: 'hello',
            },
            {
                attachmentId: 'image-1',
                name: 'pixel.png',
                kind: 'image',
                mediaType: 'image/png',
                size: 1,
                data: 'AA==',
            },
        ],
    });
    assert.match(input.text, /Inspect these inputs\./u);
    assert.match(input.text, /<attachment name="notes\.txt" mediaType="text\/plain" size=5>/u);
    assert.match(input.text, /hello/u);
    assert.match(input.text, /Attached images:/u);
    assert.deepEqual(input.images, [{type: 'image', data: 'AA==', mimeType: 'image/png'}]);
    assert.equal(input.message.role, 'user');
    assert.equal(Array.isArray(input.message.content), true);
});
