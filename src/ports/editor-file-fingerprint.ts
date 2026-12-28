import {
  EditorFileFingerprintAlgorithms,
  type EditorFileFingerprint,
} from './editor-file.js';

const UTF8_ENCODER = new TextEncoder();

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr32(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function padSha256Input(bytes: Uint8Array): DataView {
  const bitLen = bytes.byteLength * 8;
  const paddedLen = Math.ceil((bytes.byteLength + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.byteLength] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);
  return view;
}

function expandMessageSchedule(view: DataView, offset: number, w: Uint32Array): void {
  for (let i = 0; i < 16; i++) {
    w[i] = view.getUint32(offset + i * 4, false);
  }
  for (let i = 16; i < 64; i++) {
    const s0 = rotr32(w[i - 15]!, 7) ^ rotr32(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
    const s1 = rotr32(w[i - 2]!, 17) ^ rotr32(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
    w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
  }
}

function compressSha256Block(H: Uint32Array, w: Uint32Array): void {
  const s = new Uint32Array(H);
  for (let i = 0; i < 64; i++) {
    const S1 = rotr32(s[4]!, 6) ^ rotr32(s[4]!, 11) ^ rotr32(s[4]!, 25);
    const ch = (s[4]! & s[5]!) ^ (~s[4]! & s[6]!);
    const t1 = (s[7]! + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
    const S0 = rotr32(s[0]!, 2) ^ rotr32(s[0]!, 13) ^ rotr32(s[0]!, 22);
    const maj = (s[0]! & s[1]!) ^ (s[0]! & s[2]!) ^ (s[1]! & s[2]!);
    const t2 = (S0 + maj) >>> 0;
    s[7] = s[6]!;
    s[6] = s[5]!;
    s[5] = s[4]!;
    s[4] = (s[3]! + t1) >>> 0;
    s[3] = s[2]!;
    s[2] = s[1]!;
    s[1] = s[0]!;
    s[0] = (t1 + t2) >>> 0;
  }
  for (let i = 0; i < 8; i++) {
    H[i] = (H[i]! + s[i]!) >>> 0;
  }
}

function sha256HexFallback(bytes: Uint8Array): string {
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const view = padSha256Input(bytes);
  const w = new Uint32Array(64);
  for (let offset = 0; offset < view.byteLength; offset += 64) {
    expandMessageSchedule(view, offset, w);
    compressSha256Block(H, w);
  }
  return Array.from(H, (word) => word.toString(16).padStart(8, '0')).join('');
}

export function editorFileFingerprintFromBytes(
  bytes: Uint8Array,
): EditorFileFingerprint {
  let digest: string;
  if (typeof process !== 'undefined' && typeof process.getBuiltinModule === 'function') {
    const hash = process.getBuiltinModule('node:crypto').createHash(EditorFileFingerprintAlgorithms.Sha256);
    hash.update(bytes);
    digest = hash.digest('hex');
  } else {
    digest = sha256HexFallback(bytes);
  }
  return {
    algorithm: EditorFileFingerprintAlgorithms.Sha256,
    digest,
    byteLength: bytes.byteLength,
  };
}

export function editorFileFingerprintFromText(
  text: string,
): EditorFileFingerprint {
  return editorFileFingerprintFromBytes(UTF8_ENCODER.encode(text));
}

export function editorFileFingerprintsEqual(
  left: EditorFileFingerprint,
  right: EditorFileFingerprint,
): boolean {
  return (
    left.algorithm === right.algorithm &&
    left.digest === right.digest &&
    left.byteLength === right.byteLength
  );
}
