["use" "as" "let" "output" "ensure" "if" "else" "for" "in" "compute" "query" "checkpoint" "with"] @keyword
["entity_rules" "resolves" "form" "table"] @type
["fill" "type" "select" "click" "wait" "snapshot"] @function.builtin
(compute_call operator: (identifier) @function)
(let_statement name: (identifier) @variable.definition)
(output_statement name: (identifier) @variable.definition)
(for_statement item: (identifier) @variable.definition)
(reference) @variable
(entity_row_reference) @variable
(string) @string
(integer) @number
(number) @number
(boolean) @boolean
(null) @constant.builtin
