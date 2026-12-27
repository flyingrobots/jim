import { createInterface } from 'node:readline';
import { jimCommandCatalog } from '../src/adapters/jim-command-catalog.ts';
import { decodeReply, OBSTRUCTED, type JimProjection } from '../src/adapters/jim-wire.ts';

const CLI_OFFSET = 2;
const INVALID_INPUT = 2;
const JSON_FLAG = '--json';
const STARTUP = 'startup';
const TERMINAL = 'terminal';
const FIRST_REPLY = 1;
const ERROR = 'Invalid Jim report input';

function describeMode({ mode }: JimProjection) {
  const { commands } = jimCommandCatalog();
  const normal = commands.filter(command => command.modeScope === mode);
  const enabled = commands.filter(command => command.modeScope === mode || command.modeScope === TERMINAL);
  const startup = commands.filter(command => command.modeScope === STARTUP);
  return {
    name: mode,
    enabled,
    unsupported: startup.map(({ id, modeScope }) => ({ id, reason: modeScope + ' only' })),
    features: { added: normal.map(command => command.id), upgraded: [] },
    providers: { syntax: null, structural: null },
    delta: {
      from: STARTUP,
      added: enabled.map(command => command.id),
      removed: startup.map(command => command.id),
    },
  };
}

async function report(id: string) {
  let projection: JimProjection | undefined;
  let obstruction: string | null = null;
  let expected = FIRST_REPLY;
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    if (!projection && obstruction) throw new TypeError(ERROR);
    const reply = decodeReply(line, projection, expected++);
    if (reply.kind === OBSTRUCTED) {
      obstruction = reply.code;
    } else {
      projection = reply;
      obstruction = null;
    }
  }
  if (!projection && !obstruction) throw new TypeError(ERROR);
  return {
    schemaVersion: 'jedit.buffer-mode/v1',
    buffer: {
      id, basis: projection?.basis ?? null, sequence: projection?.sequence ?? null,
      dirty: null, exportTarget: null, modePack: null,
      retainedRefs: projection?.evidence ?? null, obstruction,
    },
    mode: projection ? describeMode(projection) : null,
  };
}

try {
  const [flag, id, extra] = process.argv.slice(CLI_OFFSET);
  if (flag !== JSON_FLAG || !id?.trim() || extra !== undefined) throw new TypeError(ERROR);
  process.stdout.write(JSON.stringify(await report(id)) + '\n');
} catch {
  process.stderr.write(ERROR + '\n');
  process.exitCode = INVALID_INPUT;
}
