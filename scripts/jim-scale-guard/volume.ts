import { realpath, stat, statfs } from 'node:fs/promises';
import { dirname } from 'node:path';
import { decodedJson, output, record, Unavailable } from './system.ts';
import { controlVolumeBytes, privateMode } from './manifest.ts';
import { ceilings } from './trial.ts';
import type { Plan } from './manifest.ts';

const diskBlock = 512;
const fullVolumeReserve = 64 * 1024;
export const within = (path: string, root: string) => path === root || path.startsWith(root + '/');
export async function canonical(path: string) {
  if (await realpath(path) !== path) throw new Unavailable('noncanonical inventory path');
}
export async function freeBytes(path: string) {
  const s = await statfs(path);
  return s.bavail * s.bsize;
}
async function verifyImage(volume: string, image: string) {
  const xml = await output('/usr/bin/hdiutil', ['info', '-plist']);
  const images = decodedJson(await output('/usr/bin/plutil', ['-extract', 'images', 'json', '-o', '-', '-'], undefined, xml));
  if (!Array.isArray(images)) throw new Unavailable('missing image inventory');
  const found = images.find(i => record(i) && i['image-path'] === image);
  if (!record(found) || found['image-type'] !== 'read/write' || found['shadow-path'] || !Array.isArray(found['system-entities'])) {
    throw new Unavailable('fixed writable image is missing or shadowed');
  }
  const matches = found['system-entities'].filter(e => record(e) && e['mount-point'] === volume);
  const entity = matches[0];
  const capacity = found['blockcount'];
  const blockSize = found['blocksize'];
  if (matches.length !== 1 || !record(entity) || typeof entity['dev-entry'] !== 'string'
    || typeof capacity !== 'number' || typeof blockSize !== 'number') throw new Unavailable('image does not back this mount');
  if ((await output('/usr/bin/hdiutil', ['imageinfo', '-format', image])).trim() !== 'UDRW') {
    throw new Unavailable('backing image needs a fixed read/write format');
  }
  return { device: entity['dev-entry'], capacity: capacity * blockSize };
}
export async function openVolume(plan: Plan, otherRoots: string[]) {
  const volume = plan.writableVolume;
  const image = plan.backingImage;
  if (!volume || !image) return null;
  await Promise.all([volume, image].map(canonical));
  const [mount, parent, file, binding] = await Promise.all([stat(volume), stat(dirname(volume)), stat(image), verifyImage(volume, image)]);
  const limit = plan.lease.mode === privateMode ? controlVolumeBytes : ceilings.data;
  if (file.nlink !== 1 || !file.isFile() || !mount.isDirectory() || mount.dev === parent.dev || !within(plan.cwd, volume)
    || file.size < binding.capacity || file.size > limit || !Number.isSafeInteger(binding.capacity) || binding.capacity <= 0
    || otherRoots.some(p => within(p, volume) || within(volume, p) || within(image, p)) || within(image, volume)) {
    throw new Unavailable('invalid or overlapping quota image');
  }
  const imageIdentity = {
    path: image, device: file.dev, inode: file.ino, birthMs: file.birthtimeMs,
    imageBytes: file.size, capacity: binding.capacity, mountDevice: mount.dev, mountedAs: binding.device,
  };
  const read = async () => {
    const [live, backing, space, list] = await Promise.all([stat(volume), stat(image), statfs(volume), output('/sbin/mount', [])]);
    const mounts = list.trimEnd().split('\n');
    if (live.dev !== mount.dev || backing.ino !== file.ino || backing.dev !== file.dev || backing.size !== file.size
      || !mounts.some(m => m.startsWith(binding.device + ' on ' + volume + ' (hfs,'))
      || mounts.some(m => m.includes(' on ' + volume + '/')) || space.blocks * space.bsize > binding.capacity) {
      throw new Unavailable('quota mount or backing file changed');
    }
    const free = space.bavail * space.bsize;
    const allocated = backing.blocks * diskBlock;
    return { used: allocated, rewrite: file.size, pending: Math.max(file.size - allocated, 0), free, pressure: free <= fullVolumeReserve };
  };
  return { imageIdentity, read };
}
