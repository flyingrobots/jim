import {
  SOURCE_HIGHLIGHT_ROLE,
  type SourceHighlightRole,
  type SourceHighlightSpan,
  type SourceRange,
} from '../ports/source-highlighter.js';

/**
 * The one table that maps a syntax class name to a source highlight role. The
 * native Graft adapter and the browser tree-sitter adapter both read it, so the
 * two hosts cannot disagree about which class is which role.
 */
export const SYNTAX_CLASS = {
  Comment: 'comment',
  Function: 'function',
  Keyword: 'keyword',
  Number: 'number',
  Operator: 'operator',
  Property: 'property',
  Punctuation: 'punctuation',
  String: 'string',
  Type: 'type',
  Variable: 'variable',
} as const;

export type SyntaxClass = typeof SYNTAX_CLASS[keyof typeof SYNTAX_CLASS];

export interface SyntaxPoint {
  readonly row: number;
  readonly column: number;
}

export interface SyntaxRange {
  readonly start: SyntaxPoint;
  readonly end: SyntaxPoint;
}

export interface SyntaxSpan {
  readonly className: string;
  readonly range: SyntaxRange;
}

interface SyntaxClassRoleEntry {
  readonly className: SyntaxClass;
  readonly role: SourceHighlightRole;
}

const SYNTAX_CLASS_ROLE_ENTRIES: readonly SyntaxClassRoleEntry[] = [
  { className: SYNTAX_CLASS.Comment, role: SOURCE_HIGHLIGHT_ROLE.Comment },
  { className: SYNTAX_CLASS.Function, role: SOURCE_HIGHLIGHT_ROLE.Function },
  { className: SYNTAX_CLASS.Keyword, role: SOURCE_HIGHLIGHT_ROLE.Keyword },
  { className: SYNTAX_CLASS.Number, role: SOURCE_HIGHLIGHT_ROLE.Number },
  { className: SYNTAX_CLASS.Operator, role: SOURCE_HIGHLIGHT_ROLE.Operator },
  { className: SYNTAX_CLASS.Property, role: SOURCE_HIGHLIGHT_ROLE.Property },
  { className: SYNTAX_CLASS.Punctuation, role: SOURCE_HIGHLIGHT_ROLE.Punctuation },
  { className: SYNTAX_CLASS.String, role: SOURCE_HIGHLIGHT_ROLE.String },
  { className: SYNTAX_CLASS.Type, role: SOURCE_HIGHLIGHT_ROLE.Type },
  { className: SYNTAX_CLASS.Variable, role: SOURCE_HIGHLIGHT_ROLE.Variable },
];

const FIRST_PROJECTED_LINE = 0;

export function sourceRoleForSyntaxClass(className: string): SourceHighlightRole | undefined {
  for (const entry of SYNTAX_CLASS_ROLE_ENTRIES) {
    if (entry.className === className) {
      return entry.role;
    }
  }
  return undefined;
}

export function syntaxSpansToSourceHighlights(
  spans: readonly SyntaxSpan[],
  textStartLine: number = FIRST_PROJECTED_LINE,
): readonly SourceHighlightSpan[] {
  return spans.flatMap((span) => {
    const role = sourceRoleForSyntaxClass(span.className);
    if (role == null) {
      return [];
    }
    return [{ role, range: shiftRange(span.range, textStartLine) }];
  });
}

function shiftRange(range: SyntaxRange, textStartLine: number): SourceRange {
  return {
    start: { row: range.start.row + textStartLine, column: range.start.column },
    end: { row: range.end.row + textStartLine, column: range.end.column },
  };
}
