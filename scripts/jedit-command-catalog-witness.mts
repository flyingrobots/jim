import { jimCommandCatalog } from '../src/adapters/jim-command-catalog.ts';

const CLI_OFFSET = 2;
const USAGE_ERROR = 2;
const JSON_FLAG = '--json';
const args = process.argv.slice(CLI_OFFSET);
if (args.length !== 1 || args[0] !== JSON_FLAG) {
  process.stderr.write('Usage: node scripts/jedit-command-catalog-witness.mts --json\n');
  process.exitCode = USAGE_ERROR;
} else {
  process.stdout.write(JSON.stringify(jimCommandCatalog()) + '\n');
}
