export type ProgramDslExample = Readonly<{
    purpose: string;
    source: string;
}>;

export const PROGRAM_DSL_EXAMPLES: readonly ProgramDslExample[] = Object.freeze([
    Object.freeze({
        purpose: 'Return an input value',
        source: 'output ok = input.ok',
    }),
    Object.freeze({
        purpose: 'Compute, verify, and return a derived value',
        source: [
            'let count = compute len(input.items)',
            'let ok = compute eq(count, input.expected)',
            'ensure ok',
            'output result = ok',
        ].join('\n'),
    }),
    Object.freeze({
        purpose: 'Perform browser mutations through structured targets',
        source: [
            'fill input.target with input.value',
            'select input.dropdown with input.option',
            'click input.submit',
        ].join('\n'),
    }),
    Object.freeze({
        purpose: 'Read current page metadata through the Query layer',
        source: [
            'let page = query page info',
            'output title = page.title',
            'output url = page.url',
        ].join('\n'),
    }),
    Object.freeze({
        purpose: 'Resolve a business field logically at execution time',
        source: [
            'let target = query entity.target "order.form.main" {',
            '  kind: "form.field"',
            '  fieldKey: "orderNo"',
            '}',
            'fill target with input.value',
        ].join('\n'),
    }),
    Object.freeze({
        purpose: 'Use structured control flow',
        source: [
            'if input.enabled:',
            '  output result = input.value',
            'else:',
            '  output result = input.fallback',
        ].join('\n'),
    }),
]);

const examples = PROGRAM_DSL_EXAMPLES
    .map((example) => `${example.purpose}:\n${example.source}`)
    .join('\n\n');

export const PROGRAM_DSL_AUTHORING_GUIDE = [
    'Author only the DSL syntax described here; do not invent Python/JavaScript assignment syntax.',
    'Emit values with `output name = value` (e.g. `output ok = input.ok`).',
    '`let` is only for query, checkpoint, or compute statements. Never write `let x = input.x`; reference `input.x` directly or use `output x = input.x`.',
    'Read live page metadata through Query: `let page = query page info`, or query `page title`, `page url`, `page tab_id`, and `page tabs`. Never replace observed page data with invented input.* fields.',
    'Pure expressions require the `compute` prefix (e.g. `let count = compute len(input.items)` or `ensure compute eq(input.actual, input.expected)`).',
    'Do not emit bare `true`, `false`, or `null` literals. Put constants in structured program input and reference them via input.*.',
    'Valid value roots in the main Program are input.*, vars.*, output.*, active local loop variables, and prior let bindings by local name.',
    '`failure.*` is valid only inside a dedicated recovery checkpoint body. Never reference `failure`, `failure.*`, or invent a failure flag in the main Program.',
    'Do not encode runtime tool-failure handling inside the main DSL; runtime failures pause the retained transaction for the outer debug controller.',
    'Browser mutations use `fill TARGET with VALUE` (ONLY for text, number, or textarea inputs), `select TARGET with VALUE` (REQUIRED for native `<select>`, dropdown, and combobox controls; NEVER use `fill` on `<select>`, dropdown, or combobox), and `click TARGET`. Keep concrete values in structured program input.',
    'Only when browser inspection already exposes a stable businessTag and semantic field/action identity, resolve targets inside the Program with `query entity.target "BUSINESS_TAG" { ... }`. Never guess a businessTag; use the exact businessTag and `fieldKey` (with `kind: "form.field"`) exposed by business annotations.',
    'When no logical business target is available, pass observed `[obs:...]` nodeIds directly in structured input (e.g. `input: { target: "obs:0:12", dropdown: "obs:0:15", submit: "obs:0:19", value: "alice", option: "Zone two" }`); the runtime automatically hydrates observed nodeIds (including dropdown controlKind and visible wrappers for hidden inputs). Use `browser.capture_resolve` (with `targets` for batch lookups) only when searching by text, role, or selector.',
    'Control flow uses `if VALUE:` / `else:` and `for item in VALUE:` with indentation. Do not use braces.',
    'Do not wrap submitted DSL source in Markdown fences.',
    `Compiler-valid examples:\n${examples}`,
].join('\n');
