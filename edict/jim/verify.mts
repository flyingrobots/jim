// Rebuild the release in a private application directory. CI provisions the
// exact toolchain in separate checkouts before entering this matrix job.
import { buildCompiler } from '../replace-range/tests/compiler.mjs';
import { compileObserver } from '../replace-range/tests/rope-static-bound.mjs';
import { verifyJim } from './build.mts';
import { verifyAnchors, verifyPreview } from '../anchors/build.mts';

const { ECHO_REPO, EDICT_REPO, RUST_TOOLCHAIN } = process.env;
if (!ECHO_REPO || !EDICT_REPO || !RUST_TOOLCHAIN) throw new Error('Missing pinned Jim toolchain');
const compiler = buildCompiler(EDICT_REPO, RUST_TOOLCHAIN);
verifyJim(ECHO_REPO, compileObserver(compiler));
verifyAnchors(ECHO_REPO, compileObserver(compiler));
verifyPreview(ECHO_REPO, compileObserver(compiler));
