#include "tree_sitter/parser.h"
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

enum TokenType {
  INDENT,
  DEDENT,
  EOF_TOKEN,
};

#define MAX_INDENT_DEPTH 128

typedef struct {
  uint16_t indents[MAX_INDENT_DEPTH];
  uint8_t depth;
} Scanner;

void *tree_sitter_rpa_dsl_external_scanner_create(void) {
  Scanner *scanner = calloc(1, sizeof(Scanner));
  scanner->indents[0] = 0;
  scanner->depth = 1;
  return scanner;
}

void tree_sitter_rpa_dsl_external_scanner_destroy(void *payload) {
  free(payload);
}

unsigned tree_sitter_rpa_dsl_external_scanner_serialize(void *payload, char *buffer) {
  Scanner *scanner = payload;
  unsigned size = 0;
  buffer[size++] = (char)scanner->depth;
  for (uint8_t i = 0; i < scanner->depth && size + 1 < TREE_SITTER_SERIALIZATION_BUFFER_SIZE; i++) {
    buffer[size++] = (char)(scanner->indents[i] & 0xff);
    buffer[size++] = (char)(scanner->indents[i] >> 8);
  }
  return size;
}

void tree_sitter_rpa_dsl_external_scanner_deserialize(void *payload, const char *buffer, unsigned length) {
  Scanner *scanner = payload;
  memset(scanner, 0, sizeof(*scanner));
  scanner->indents[0] = 0;
  scanner->depth = 1;
  if (length == 0) return;
  unsigned index = 0;
  uint8_t depth = (uint8_t)buffer[index++];
  if (depth == 0 || depth > MAX_INDENT_DEPTH) return;
  scanner->depth = depth;
  for (uint8_t i = 0; i < depth && index + 1 < length; i++) {
    scanner->indents[i] = (uint16_t)(unsigned char)buffer[index++];
    scanner->indents[i] |= (uint16_t)(unsigned char)buffer[index++] << 8;
  }
}

bool tree_sitter_rpa_dsl_external_scanner_scan(void *payload, TSLexer *lexer, const bool *valid_symbols) {
  Scanner *scanner = payload;
  if (!valid_symbols[INDENT] && !valid_symbols[DEDENT] && !valid_symbols[EOF_TOKEN]) return false;

  if (lexer->eof(lexer)) {
    if (valid_symbols[DEDENT] && scanner->depth > 1) {
      scanner->depth--;
      lexer->result_symbol = DEDENT;
      return true;
    }
    if (valid_symbols[EOF_TOKEN]) {
      lexer->result_symbol = EOF_TOKEN;
      return true;
    }
    return false;
  }

  uint16_t indent = 0;
  while (lexer->lookahead == ' ') {
    indent++;
    lexer->advance(lexer, true);
  }
  // Tabs are compiler-invalid indentation. Do not manufacture an indent token;
  // the normal parser will surface the line as erroneous input.
  if (lexer->lookahead == '\t') return false;
  // Blank lines carry no indentation semantics; grammar consumes the newline.
  if (lexer->lookahead == '\r' || lexer->lookahead == '\n') return false;

  const uint16_t current = scanner->indents[scanner->depth - 1];
  if (indent > current && valid_symbols[INDENT]) {
    if (scanner->depth >= MAX_INDENT_DEPTH) return false;
    scanner->indents[scanner->depth++] = indent;
    lexer->result_symbol = INDENT;
    return true;
  }
  if (indent < current && valid_symbols[DEDENT]) {
    scanner->depth--;
    lexer->result_symbol = DEDENT;
    return true;
  }
  return false;
}
