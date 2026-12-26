// Rebuilds the rope lawpacks' vendor outputs with a given compiler in a scratch
// copy and requires every byte to match the committed vendor directories.
// Usage: node edict/replace-range/tests/rope-vendor.mjs <compiler binary>
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROPE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'rope');
const LAWPACKS = [['edict.lawpack.json', 'jedit-text-2'], ['basis-read.lawpack.json', 'jedit-text-2-basis-read']];

export function checkRopeVendor(compiler) {
  const scratch = mkdtempSync(path.join(tmpdir(), 'rope-vendor-'));
  const mismatches = [];
  try {
    for (const [lawpack, vendor] of LAWPACKS) {
      cpSync(path.join(ROPE, lawpack), path.join(scratch, lawpack));
      const settings = JSON.stringify({ schema: 'edict.compiler.settings/v1', type: 'compilerSettings',
        operation: 'build', lawpack });
      execFileSync(compiler, [], { cwd: scratch, input: `${settings}\n`, stdio: ['pipe', 'pipe', 'inherit'] });
      const committed = path.join(ROPE, 'vendor', vendor);
      const rebuilt = path.join(scratch, 'vendor', vendor);
      const names = new Set([...readdirSync(committed), ...readdirSync(rebuilt)]);
      for (const name of [...names].sort()) {
        let same = false;
        try { same = readFileSync(path.join(committed, name)).equals(readFileSync(path.join(rebuilt, name))); } catch { same = false; }
        if (!same) mismatches.push(`${vendor}/${name}`);
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return mismatches;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const compiler = process.argv[2];
  if (!compiler) throw new Error('usage: rope-vendor.mjs <compiler binary>');
  const mismatches = checkRopeVendor(path.resolve(compiler));
  if (mismatches.length > 0) {
    process.stderr.write(`rope vendor outputs differ from the compiler's rebuild:\n${mismatches.join('\n')}\n`);
    process.exit(1);
  }
  process.stdout.write('rope vendor outputs match the rebuild\n');
}
