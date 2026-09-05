// Editor CST for the current Automation DSL. The hand parser under
// agent/src/program/dsl/parser remains the execution/compiler authority.
module.exports = grammar({
  name: 'rpa_dsl',

  externals: $ => [$._indent, $._dedent, $._eof],
  extras: $ => [/[ \t]+/],
  word: $ => $.identifier,

  rules: {
    source_file: $ => repeat(choice($.import_declaration, $._statement, $._newline)),

    import_declaration: $ => seq(
      'use',
      field('kind', choice('entity_rules', 'resolves')),
      field('name', $.string),
      'as',
      field('alias', $.identifier),
      $._line_end,
    ),

    _statement: $ => choice(
      $.if_statement,
      $.for_statement,
      $.let_statement,
      $.output_statement,
      $.ensure_statement,
      $.checkpoint_statement,
      $.action_statement,
    ),

    if_statement: $ => seq(
      'if', field('condition', $.dsl_expression), ':', $._newline,
      $._indent, field('then', $.block), $._dedent,
      optional(seq('else', ':', $._newline, $._indent, field('else', $.block), $._dedent)),
    ),

    for_statement: $ => seq(
      'for', field('item', $.identifier), 'in', field('iterable', $.dsl_expression), ':', $._newline,
      $._indent, field('body', $.block), $._dedent,
    ),

    block: $ => repeat1(choice($._statement, $._newline)),

    // The compiler only accepts query, compute, or `use checkpoint` on the
    // right side of let. A bare ref here would create a second language.
    let_statement: $ => seq(
      'let', field('name', $.identifier), '=',
      field('value', choice($.checkpoint_expression, $.query_expression, $.compute_expression)),
      $._line_end,
    ),

    output_statement: $ => seq(
      'output', field('name', $.identifier), '=', field('value', $.dsl_expression), $._line_end,
    ),

    ensure_statement: $ => seq('ensure', field('condition', $.dsl_expression), $._line_end),

    checkpoint_statement: $ => seq(
      'use', 'checkpoint', field('id', $.string),
      optional(seq('with', field('inputs', $.object))),
      $._line_end,
    ),

    checkpoint_expression: $ => seq(
      'use', 'checkpoint', field('id', $.string),
      optional(seq('with', field('inputs', $.object))),
    ),

    action_statement: $ => choice(
      $.business_action,
      $.value_action,
      $.click_action,
      $.wait_action,
      $.snapshot_action,
    ),

    value_action: $ => seq(
      field('action', choice('fill', 'type', 'select')),
      field('target', $.action_reference),
      'with', field('value', $.reference),
      $._line_end,
    ),

    click_action: $ => seq('click', field('target', $.action_reference), $._line_end),
    wait_action: $ => seq('wait', field('duration', $.integer), $._line_end),
    snapshot_action: $ => seq('snapshot', $._line_end),

    business_action: $ => choice(
      seq('fill', 'form', field('business_tag', $.string), 'field', field('field', $.string), 'with', field('value', $.reference), $._line_end),
      seq('click', 'form', field('business_tag', $.string), 'action', field('intent', $.string), $._line_end),
      seq('fill', 'table', field('business_tag', $.string), 'filter', field('filter', $.string), 'with', field('value', $.reference), $._line_end),
      seq('click', 'table', field('business_tag', $.string), 'action', field('intent', $.string), $._line_end),
    ),

    // parseExpression() accepts exactly a ref or a top-level compute call.
    dsl_expression: $ => choice($.compute_expression, $.reference),

    query_expression: $ => choice(
      $.page_query_expression,
      seq('query', choice('entity', 'entity.target'), field('business_tag', $.string), field('payload', $.object)),
      seq('query', choice('table', 'form'), field('business_tag', $.string), field('operation', $.identifier)),
      seq('query', field('target', $.action_reference)),
    ),

    page_query_expression: $ => seq(
      'query', 'page', field('field', $.page_field),
    ),

    page_field: $ => choice('info', 'title', 'url', 'tab_id', 'tabs'),

    // parseComputeExpression() requires the top-level value to be an operator call.
    compute_expression: $ => seq('compute', $.compute_call),

    compute_value: $ => choice(
      $.string,
      $.number,
      $.boolean,
      $.null,
      $.reference,
      $.compute_call,
    ),

    compute_call: $ => seq(
      field('operator', $.identifier), '(',
      optional(seq($.compute_value, repeat(seq(',', $.compute_value)))),
      ')',
    ),

    // Object literals are YAML-compatible in the compiler. This CST keeps the
    // common key/value subset structured and deliberately leaves deeper YAML
    // semantics to compiler validation.
    object: $ => choice(
      seq('{', '}'),
      seq('{', $.object_entry, repeat(seq(',', $.object_entry)), '}'),
      seq('{', $._newline, $._indent, repeat1(seq($.object_entry, $._newline)), $._dedent, '}'),
    ),

    object_entry: $ => seq(
      field('key', choice($.identifier, $.string)), ':',
      field('value', choice($.string, $.number, $.boolean, $.null, $.reference)),
    ),

    // Compiler reference expressions are dotted paths. Entity row targets are
    // syntactically special and only accepted in action/query target positions.
    reference: $ => token(/[A-Za-z_][A-Za-z0-9_.]*/),
    entity_row_reference: $ => token(/[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*\.row\([A-Za-z0-9_.]+\)(?:\.[A-Za-z_][A-Za-z0-9_]*)?/),
    action_reference: $ => choice($.entity_row_reference, $.reference),

    _line_end: $ => choice($._newline, $._eof),
    _newline: $ => /\r?\n/,
    identifier: $ => /[A-Za-z_][A-Za-z0-9_]*/,
    string: $ => token(seq('"', repeat(choice(/[^"\\\n]/, /\\./)), '"')),
    integer: $ => token(/\d+/),
    number: $ => token(/-?(?:\d+(?:\.\d+)?)(?:[eE][+-]?\d+)?/),
    boolean: $ => choice('true', 'false'),
    null: $ => 'null',
  },
});
