// Capture the public node:test registration boundary in a separate process.
// No test body is executed. Hosted workers still use the real node:test.
import { registerHooks } from 'node:module';
registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== 'node:test') return next(specifier, context);
    const source = 'export default function register(name) { console.log(JSON.stringify(name)); }';
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) };
  },
});
