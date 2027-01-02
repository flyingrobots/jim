import type { Plan } from './manifest.ts';
export function sandboxArgs(plan: Plan) {
  const policy = [
    '(version 1)(allow default)',
    '(deny file-write* network* mach-lookup mach-register file-mount file-unmount (with no-report))',
    '(deny signal (with no-report))(allow signal (target same-sandbox))',
    '(deny syscall-unix (syscall-number SYS_setpgid) (syscall-number SYS_setsid))',
    '(deny syscall-unix (with errno ENOSYS) (syscall-number SYS_posix_spawn))',
    '(allow file-write-data (literal "/dev/null"))',
  ];
  const args: string[] = [];
  if (plan.writableVolume) {
    args.push('-D', 'WRITABLE=' + plan.writableVolume);
    policy.push('(allow file-write* (subpath (param "WRITABLE")))');
  }
  return [...args, '-p', policy.join('\n')];
}
