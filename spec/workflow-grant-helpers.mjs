// The workflow hardening specs read workflow files as text, without a YAML parser. That is sound only
// while a grant is spelled in plain words, so these rules refuse the spellings that hide one.

const DISGUISES = Object.freeze([
  // `"\x77rite"`: only the \x, \u and \U escapes can stand for a letter.
  { fault: 'a YAML character escape', pattern: /\\[xuU]/ },
  // An escaped line break joins two halves of a word. A shell continuation has a space before it.
  { fault: 'a word joined across lines', pattern: /[\w-]\\$/m },
  // Tags, anchors, quotes and `?` keys: a line at column 0 is blank, a comment or a plain `key:`.
  { fault: 'a top-level line that is not a plain key', pattern: /^(?!\s|$|#|[a-z][\w-]*:(?:\s|$))/m },
]);

const GRANTS = Object.freeze([
  { fault: 'a permissions key below the top level', pattern: /^[ \t].*\bpermissions\b/im },
  { fault: 'a write grant', pattern: /\bwrite(?:-all)?\b/i },
]);

const faultsIn = (rules, text) => rules.filter(({ pattern }) => pattern.test(text)).map(({ fault }) => fault);

// What a workflow may never contain, whatever it grants.
export const disguisedSpellings = (text) => faultsIn(DISGUISES, text);

// What a workflow that holds only the read-only top-level token may not contain.
export const grantFaults = (text) => faultsIn([...GRANTS, ...DISGUISES], text);

// Job-level grants beyond `contents: read`, most of them spelled so that the plain words are hidden.
export const DISGUISED_JOB_GRANTS = Object.freeze([
  'permissions:\n      actions: "\\x77rite"',
  'permissions:\n      actions: "write"',
  '"\\x70ermissions": "\\x77rite-all"',
  '"\\u0070ermissions":\n      actions: "\\u0077rite"',
  '"\\U00000070ermissions":\n      actions: "\\U00000077rite"',
  '"permissions": read-all',
  '!!str permissions: read-all',
  '? permissions\n    : read-all',
  '? "permis\\\n      sions"\n    : { actions: "wri\\\n      te" }',
]);

export const withJobGrant = (text, grant) => text.replace(/^jobs:\n/m, () => `jobs:\n  extra:\n    ${grant}\n`);
