import { writeSync } from 'node:fs';
import { jeditStartupCliAction } from './adapters/jedit-startup-cli.js';

const CLI_OFFSET = 2;
const STDOUT_FILE_DESCRIPTOR = 1;

const startupCliAction = jeditStartupCliAction(process.argv.slice(CLI_OFFSET));
if (startupCliAction != null) {
  writeSync(STDOUT_FILE_DESCRIPTOR, startupCliAction.text);
} else if (process.argv.length > CLI_OFFSET) {
  const { runJim } = await import('./adapters/jim-terminal.js');
  process.exitCode = await runJim(process.argv.slice(CLI_OFFSET));
} else {
  const { runJeditWorkspace } = await import('./main-workspace.js');
  await runJeditWorkspace();
}
