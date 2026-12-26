import type Parser from 'web-tree-sitter';
import { SYNTAX_CLASS, type SyntaxClass, type SyntaxSpan } from '../syntax-class-roles.js';

type RustNode = Parser.SyntaxNode;

const NODE_COMMENT = new Set(['line_comment', 'block_comment']);
// A literal is one span; its quotes and escapes are not classified separately.
const NODE_STRING = new Set(['string_literal', 'raw_string_literal', 'char_literal']);
const NODE_NUMBER = new Set(['integer_literal', 'float_literal']);
const NODE_TYPE = new Set(['type_identifier', 'primitive_type']);
const NODE_PROPERTY = new Set(['field_identifier', 'shorthand_field_identifier']);
const NODE_NAMED_KEYWORD = new Set(['mutable_specifier', 'self', 'super', 'crate', 'boolean_literal']);
const NODE_IDENTIFIER = 'identifier';
const NODE_FUNCTION_ITEM = 'function_item';
const NODE_MACRO_INVOCATION = 'macro_invocation';
const NODE_CALL = 'call_expression';
const NODE_SCOPED_IDENTIFIER = 'scoped_identifier';
const NODE_GENERIC_FUNCTION = 'generic_function';
const FIELD_NAME = 'name';
const FIELD_MACRO = 'macro';
const FIELD_FUNCTION = 'function';

const KEYWORDS = new Set([
  'as', 'async', 'await', 'break', 'const', 'continue', 'dyn', 'else', 'enum', 'extern', 'fn', 'for',
  'if', 'impl', 'in', 'let', 'loop', 'match', 'mod', 'move', 'mut', 'pub', 'ref', 'return', 'static',
  'struct', 'trait', 'type', 'union', 'unsafe', 'use', 'where', 'while',
]);
const OPERATORS = new Set([
  '=', '=>', '->', '+', '-', '*', '/', '%', '&&', '||', '!', '==', '!=', '<', '<=', '>', '>=',
  '&', '|', '^', '<<', '>>', '+=', '-=', '*=', '/=', '..', '..=', '?',
]);
const PUNCTUATION = new Set(['(', ')', '{', '}', '[', ']', ';', ',', '.', ':', '::', '#']);

function isFieldOf(node: RustNode, parentTypes: ReadonlySet<string>, field: string): boolean {
  const parent = node.parent;
  if (parent === null || !parentTypes.has(parent.type)) {
    return false;
  }
  const named = parent.childForFieldName(field);
  return named !== null && named.id === node.id;
}

const NAME_FUNCTION_PARENTS = new Set([NODE_FUNCTION_ITEM, 'function_signature_item']);
const CALLEE_PARENTS = new Set([NODE_CALL, NODE_GENERIC_FUNCTION]);

function isCalleeName(node: RustNode): boolean {
  if (isFieldOf(node, CALLEE_PARENTS, FIELD_FUNCTION)) {
    return true;
  }
  const parent = node.parent;
  if (parent === null) {
    return false;
  }
  // `a::b(..)` and `x.b(..)`: the last segment of a callee path is the function.
  const callee = parent.parent;
  const isLastSegment = isFieldOf(node, new Set([NODE_SCOPED_IDENTIFIER]), FIELD_NAME);
  return isLastSegment && callee !== null && CALLEE_PARENTS.has(callee.type);
}

function classifyIdentifier(node: RustNode): SyntaxClass {
  if (isFieldOf(node, NAME_FUNCTION_PARENTS, FIELD_NAME)
    || isFieldOf(node, new Set([NODE_MACRO_INVOCATION]), FIELD_MACRO)
    || isCalleeName(node)) {
    return SYNTAX_CLASS.Function;
  }
  return SYNTAX_CLASS.Variable;
}

function classifyAnonymous(type: string): SyntaxClass | undefined {
  if (KEYWORDS.has(type)) {
    return SYNTAX_CLASS.Keyword;
  }
  if (OPERATORS.has(type)) {
    return SYNTAX_CLASS.Operator;
  }
  return PUNCTUATION.has(type) ? SYNTAX_CLASS.Punctuation : undefined;
}

function classifyNamed(node: RustNode): SyntaxClass | undefined {
  const type = node.type;
  if (NODE_COMMENT.has(type)) return SYNTAX_CLASS.Comment;
  if (NODE_STRING.has(type)) return SYNTAX_CLASS.String;
  if (NODE_NUMBER.has(type)) return SYNTAX_CLASS.Number;
  if (NODE_TYPE.has(type)) return SYNTAX_CLASS.Type;
  if (NODE_PROPERTY.has(type)) return SYNTAX_CLASS.Property;
  if (NODE_NAMED_KEYWORD.has(type)) return SYNTAX_CLASS.Keyword;
  return type === NODE_IDENTIFIER ? classifyIdentifier(node) : undefined;
}

export function classifyRustNode(node: RustNode): SyntaxClass | undefined {
  return node.isNamed() ? classifyNamed(node) : classifyAnonymous(node.type);
}

function isWholeSpanNode(node: RustNode): boolean {
  return NODE_COMMENT.has(node.type) || NODE_STRING.has(node.type);
}

/** Walks the tree and emits one span per classified leaf, comment or literal. */
export function collectRustSyntaxSpans(root: RustNode): readonly SyntaxSpan[] {
  const spans: SyntaxSpan[] = [];
  const stack: RustNode[] = [root];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (node.childCount > 0 && !isWholeSpanNode(node)) {
      for (let index = node.childCount - 1; index >= 0; index -= 1) {
        const child = node.child(index);
        if (child !== null) stack.push(child);
      }
      continue;
    }
    const className = classifyRustNode(node);
    if (className !== undefined) {
      spans.push({
        className,
        range: {
          start: { row: node.startPosition.row, column: node.startPosition.column },
          end: { row: node.endPosition.row, column: node.endPosition.column },
        },
      });
    }
  }
  return spans;
}
