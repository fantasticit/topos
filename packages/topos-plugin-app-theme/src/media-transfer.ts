import { mediaDigest } from './media-digest.js';
import { appendFile, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { localMediaSource } from './media-store.js';
import { MAX_VIDEO_BYTES } from './media-types.js';
interface Transfer {
  directory: string;
  file: string;
  expected: number;
  sha256: string;
  index: number;
  bytes: number;
  busy: boolean;
  timer: NodeJS.Timeout;
}
export class MediaTransfer {
  private starting = false;
  private readonly transfers = new Map<string, Transfer>();
  constructor(private readonly root: string) {}
  async begin(bytes: number, sha256: string) {
    if (
      this.starting ||
      this.transfers.size > 0 ||
      !Number.isSafeInteger(bytes) ||
      bytes < 1 ||
      bytes > MAX_VIDEO_BYTES ||
      !/^[a-f0-9]{64}$/u.test(sha256)
    ) {
      throw new Error('MEDIA_TRANSFER_INVALID');
    }
    const id = crypto.randomUUID();
    this.starting = true;
    let directory: string;
    try {
      await mkdir(this.root, { recursive: true, mode: 0o700 });
      directory = await mkdtemp(path.join(this.root, 'media-transfer-'));
    } catch (error) {
      this.starting = false;
      throw error;
    }
    const file = path.join(directory, 'payload');
    try {
      await writeFile(file, '', { flag: 'wx', mode: 0o600 });
    } catch (error) {
      this.starting = false;
      await rm(directory, { recursive: true, force: true });
      throw error;
    }
    const timer = setTimeout(() => {
      void this.cancel(id).catch(() => undefined);
    }, 15 * 60_000);
    timer.unref();
    this.transfers.set(id, {
      directory,
      file,
      expected: bytes,
      sha256,
      index: 0,
      bytes: 0,
      busy: false,
      timer,
    });
    this.starting = false;
    return { id, chunkBytes: 1024 * 1024 };
  }
  private entry(id: string) {
    const entry = this.transfers.get(id);
    if (!entry || entry.busy) {
      throw new Error('MEDIA_TRANSFER_UNAVAILABLE');
    }
    return entry;
  }
  async append(id: string, index: number, base64: string) {
    const entry = this.entry(id);
    if (
      index !== entry.index ||
      typeof base64 !== 'string' ||
      base64.length > Math.ceil((1024 * 1024) / 3) * 4
    ) {
      throw new Error('MEDIA_TRANSFER_SEQUENCE');
    }
    const bytes = Buffer.from(base64, 'base64');
    if (
      !bytes.length ||
      bytes.toString('base64') !== base64 ||
      bytes.length > 1024 * 1024 ||
      entry.bytes + bytes.length > entry.expected
    ) {
      throw new Error('MEDIA_TRANSFER_INVALID');
    }
    entry.busy = true;
    try {
      await appendFile(entry.file, bytes);
      entry.bytes += bytes.length;
      entry.index++;
      return { bytes: entry.bytes, nextIndex: entry.index };
    } finally {
      entry.busy = false;
    }
  }
  async finish<T>(
    id: string,
    consume: (source: AsyncIterable<Uint8Array>) => Promise<T>,
  ): Promise<T> {
    const entry = this.entry(id);
    entry.busy = true;
    try {
      if (
        entry.bytes !== entry.expected ||
        (await mediaDigest(await readFile(entry.file))) !== entry.sha256
      ) {
        throw new Error('MEDIA_TRANSFER_DIGEST');
      }
      return await consume(localMediaSource(entry.file));
    } finally {
      entry.busy = false;
      await this.cancel(id);
    }
  }
  async cancel(id: string) {
    const entry = this.entry(id);
    this.transfers.delete(id);
    clearTimeout(entry.timer);
    await rm(entry.directory, { recursive: true, force: true });
    return { state: 'cancelled' };
  }
}
