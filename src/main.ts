import { writeSync } from 'node:fs';
import { jeditStartupCliAction } from './adapters/jedit-startup-cli.js';

const CLI_OFFSET = 2;
const STDOUT_FILE_DESCRIPTOR = 1;

const startupCliAction = jeditStartupCliAction(process.argv.slice(CLI_OFFSET));
if (startupCliAction != null) {
  writeSync(STDOUT_FILE_DESCRIPTOR, startupCliAction.text);
} else {
  const { runJim } = await import('./adapters/jim-terminal.js');
  process.exitCode = await runJim(process.argv.slice(CLI_OFFSET));
}
