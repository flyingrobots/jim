import { relative } from 'node:path';
import type { TestEvent } from 'node:test/reporters';

// Schema-2 fixture proofs run here. The real host witness stays in echo-authority.
export default async function* fileTiming(source: AsyncIterable<TestEvent>) {
  for await (const event of source) {
    if (event.type !== 'test:summary' || !event.data.file) continue;
    const path = relative(process.cwd(), event.data.file).replaceAll('\\', '/');
    yield `# ${path} ${Math.round(event.data.duration_ms)}ms\n`;
  }
}
