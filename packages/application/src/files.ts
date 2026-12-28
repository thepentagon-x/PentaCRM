import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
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
  /** Keys of files written before this moment, one folder at a time. */
  async *olderThan(moment: Date): AsyncGenerator<string[]> {
    for (const folder of (await readdir(this.dir).catch(() => [])).filter((name) => /^[a-f0-9]{2}$/.test(name))) {
      const names = await readdir(path.join(this.dir, folder));
      const keys: string[] = [];
      for (const key of names.filter((name) => /^[a-f0-9]{48}$/.test(name))) {
        const found = await stat(this.#path(key)).catch(() => null);
        if (found && found.mtime < moment) keys.push(key);
      }
      if (keys.length > 0) yield keys;
    }
  }
  /** A file that is already gone is not an error. */
  async remove(keys: string[]): Promise<void> {
    await Promise.all(keys.map((key) => rm(this.#path(key), { force: true })));
  }
}
