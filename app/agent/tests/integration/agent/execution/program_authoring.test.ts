import test from 'node:test';
import assert from 'node:assert/strict';
import {
    PROGRAM_DSL_AUTHORING_GUIDE,
    PROGRAM_DSL_EXAMPLES,
    PROGRAM_FIRST_SYSTEM_PROMPT,
} from '@rpa/harness/execution';
import {compileDslSource} from '@rpa/executor/language';

test('program authoring examples stay accepted by the real DSL compiler', () => {
    for (const example of PROGRAM_DSL_EXAMPLES) {
        assert.doesNotThrow(
            () => compileDslSource(example.source),
            `authoring example is stale: ${example.purpose}`,
        );
    }
});

test('program prompts explicitly require select instead of fill for <select> and dropdown controls', () => {
    assert.match(PROGRAM_DSL_AUTHORING_GUIDE, /select TARGET with VALUE/u);
    assert.match(PROGRAM_DSL_AUTHORING_GUIDE, /<select>/u);
    assert.match(PROGRAM_DSL_AUTHORING_GUIDE, /NEVER use `fill`/u);
    assert.match(PROGRAM_FIRST_SYSTEM_PROMPT, /select TARGET with VALUE/u);
    assert.match(PROGRAM_FIRST_SYSTEM_PROMPT, /<select>/u);
});
