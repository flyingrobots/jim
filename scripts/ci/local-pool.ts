const LOCAL_WORKERS = 2;

export async function runPool(names: readonly string[], run: (name: string) => Promise<void>) {
  const queue = names.values();
  async function worker() {
    for (const name of queue) await run(name);
  }
  await Promise.all(Array.from({ length: LOCAL_WORKERS }, worker));
}
