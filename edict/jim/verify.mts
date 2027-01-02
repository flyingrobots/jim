import { preflight } from '../../scripts/ci/jim-pin.ts';
import { verifyPackages } from './verify-packages.mts';

await verifyPackages(preflight());
