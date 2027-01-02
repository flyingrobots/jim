declare module 'node:ffi' {
  export function dlopen(path: string, functions: {
    getrusage: { arguments: ['i32', 'pointer']; return: 'i32' };
  }): { functions: { getrusage(who: number, usage: Buffer): number }; lib: { close(): void } };
}
