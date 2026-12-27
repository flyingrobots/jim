import { checkout } from './git-checkout.mjs';

export const { REPO_ROOT, discoverRepoRoot } = checkout(process.cwd());
