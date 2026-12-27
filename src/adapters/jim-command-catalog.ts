import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

// Offline discovery data only. Jim.edict owns all physical key decisions.
const SCHEMA_VERSION = 'jim.commands/v1';
const SHIFT = 1;
const UNMODIFIED = 0;
const KEY = z.strictObject({
  key: z.string().length(1),
  modifiers: z.literal([UNMODIFIED, SHIFT]),
  composing: z.literal(false),
});
const Descriptor = z.strictObject({
  id: z.string().regex(/^[a-z]+(?:-[a-z]+)*$/u),
  names: z.array(z.string().min(1)).nonempty(),
  keyForms: z.array(KEY),
  effectClass: z.enum(['edit', 'print', 'open', 'exit']),
  modeScope: z.enum(['normal', 'startup', 'terminal']),
  basisPolicy: z.enum(['current-projection', 'open-or-recover', 'none']),
  previewPolicy: z.literal('none'),
  replayPolicy: z.enum(['retain-change', 'repeat-last-change', 'none']),
  registerEffects: z.enum(['displaced-byte', 'restore-or-empty', 'unchanged']),
  proofSurface: z.enum(['edit-receipt', 'repeat-receipt', 'opening-projection', 'terminal-exit', 'startup-output']),
});
type Description = z.infer<typeof Descriptor>;

function form(key: string, modifiers: typeof SHIFT | typeof UNMODIFIED = UNMODIFIED): z.infer<typeof KEY> {
  return { key, modifiers, composing: false };
}

const edit = {
  effectClass: 'edit',
  modeScope: 'normal',
  basisPolicy: 'current-projection',
  previewPolicy: 'none',
  replayPolicy: 'retain-change',
  registerEffects: 'displaced-byte',
  proofSurface: 'edit-receipt',
} as const;

const startup = {
  effectClass: 'print',
  modeScope: 'startup',
  basisPolicy: 'none',
  previewPolicy: 'none',
  replayPolicy: 'none',
  registerEffects: 'unchanged',
  proofSurface: 'startup-output',
} as const;

// Only keyForms are host events. Names are the public terminal or argv
// spellings. Ctrl-C is consumed locally and never becomes a host event.
const inventory: Description[] = [
  { id: 'erase', names: ['x'], keyForms: [form('x')], ...edit },
  { id: 'help', names: ['-h', '--help'], keyForms: [], ...startup },
  {
    id: 'open', names: ['FILE'], keyForms: [], ...startup, effectClass: 'open',
    basisPolicy: 'open-or-recover', registerEffects: 'restore-or-empty', proofSurface: 'opening-projection',
  },
  {
    id: 'quit', names: ['Ctrl-C'], keyForms: [], ...startup, effectClass: 'exit',
    modeScope: 'terminal', proofSurface: 'terminal-exit',
  },
  {
    id: 'repeat', names: ['.'], keyForms: [form('.')], ...edit,
    replayPolicy: 'repeat-last-change', proofSurface: 'repeat-receipt',
  },
  { id: 'toggle-case', names: ['~'], keyForms: [form('~'), form('`', SHIFT)], ...edit },
  { id: 'version', names: ['-V', '--version'], keyForms: [], ...startup },
];

// A structurally plausible descriptor with a different policy or key is
// unsafe for discovery. Accept only this release's complete description.
export const JimCommandDescriptor = Descriptor.refine(
  value => inventory.some(entry => isDeepStrictEqual(value, entry)),
  'Command does not match this Jim release',
);
export type JimCommandDescriptor = z.infer<typeof JimCommandDescriptor>;

export const JimCommandCatalog = z.strictObject({
  schemaVersion: z.literal(SCHEMA_VERSION),
  commands: z.array(JimCommandDescriptor).length(inventory.length),
}).refine(
  value => value.commands.every((entry, index) => entry.id === inventory[index]?.id),
  'Expected every command once in canonical order',
);
export type JimCommandCatalog = z.infer<typeof JimCommandCatalog>;

/** Parse a fresh projection so callers cannot mutate the release inventory. */
export function jimCommandCatalog(): JimCommandCatalog {
  return JimCommandCatalog.parse({ schemaVersion: SCHEMA_VERSION, commands: inventory });
}
