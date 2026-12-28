import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Uploaded files on disk under random names.
 * ponytail: a local folder, which several servers must mount as one shared volume. Swap this class
 * for object storage when that stops being practical.
 */
export class FileStore {
  constructor(readonly dir: string) {}

  #path(key: string): string {
    if (!/^[a-f0-9]{48}$/.test(key)) throw new Error('Invalid storage key');
    return path.join(this.dir, key.slice(0, 2), key);
  }
  async put(data: Buffer): Promise<string> {
    const key = randomBytes(24).toString('hex');
    const file = this.#path(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, data, { flag: 'wx' });
    return key;
  }
  stream = (key: string) => createReadStream(this.#path(key));
  exists = (key: string) =>
    stat(this.#path(key)).then(
      () => true,
      () => false,
    );
  /** A file that is already gone is not an error. */
  async remove(keys: string[]): Promise<void> {
    await Promise.all(keys.map((key) => rm(this.#path(key), { force: true })));
  }
}
