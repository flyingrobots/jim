// Exercise the package workers with the preloaded fixture compiler.
// The verifier CLI owns real provider admission, covered by jim-pin.spec.
import { verifyPackages } from '../edict/jim/verify-packages.mts';

const root = process.env.ECHO_REPO;
const rust = process.env.RUST_TOOLCHAIN;
if (!root || rust !== 'fixture') throw new Error('Expected the isolated compiler fixture');
await verifyPackages({ echo: root, edict: root, rust });
