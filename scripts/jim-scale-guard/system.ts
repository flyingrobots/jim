import { execFile } from 'node:child_process';

const KiB = 1024;
const metadataTimeoutMs = 2_500;
export class Unavailable extends Error {}
export function output(command: string, args: string[], env?: NodeJS.ProcessEnv, input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, {
      timeout: metadataTimeoutMs, maxBuffer: 512 * KiB, env, encoding: 'utf8', killSignal: 'SIGKILL',
    }, (error, stdout) => error ? reject(error) : resolve(stdout));
    child.stdin?.on('error', reject);
    child.stdin?.end(input);
  });
}
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export function decodedJson(value: string): Json { return JSON.parse(value); }
export function record(value: Json | undefined): value is { [key: string]: Json } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
