import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, mkdir, open, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  PORTABLE_LIMITS,
  invalidArchive,
  portablePath,
  unpackPortableZip,
} from './portable-zip.js';

interface PackageFile {
  path: string;
  bytes: number;
  sha256: string;
  executable?: boolean;
}
function manifestOf(bytes: Uint8Array | undefined): PackageFile[] {
  if (bytes === undefined || bytes.byteLength > 1024 ** 2) {
    return invalidArchive();
  }
  const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as Record<
    string,
    unknown
  >;
  if (
    value.format !== 'topos-plugin' ||
    value.version !== 1 ||
    !Array.isArray(value.platforms) ||
    !value.platforms.includes(process.platform) ||
    !Array.isArray(value.architectures) ||
    !value.architectures.includes(process.arch) ||
    !Array.isArray(value.files) ||
    value.files.length >= PORTABLE_LIMITS.entries
  ) {
    return invalidArchive();
  }
  return value.files.map((raw: unknown) => {
    if (typeof raw !== 'object' || raw === null) {
      return invalidArchive();
    }
    const file = raw as PackageFile;
    if (
      typeof file.path !== 'string' ||
      !Number.isSafeInteger(file.bytes) ||
      file.bytes < 0 ||
      file.bytes > PORTABLE_LIMITS.file ||
      !/^[a-f0-9]{64}$/u.test(file.sha256) ||
      (file.executable !== undefined && typeof file.executable !== 'boolean')
    ) {
      return invalidArchive();
    }
    portablePath(file.path);
    return file;
  });
}
async function readArchive(source: string, signal?: AbortSignal): Promise<Buffer> {
  const file = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await file.stat();
    if (!before.isFile() || before.size > PORTABLE_LIMITS.archive) {
      return invalidArchive();
    }
    const buffer = Buffer.alloc(before.size + 1);
    let size = 0;
    while (size < buffer.length) {
      signal?.throwIfAborted();
      const result = await file.read(buffer, size, Math.min(64 * 1024, buffer.length - size), null);
      if (result.bytesRead === 0) {
        break;
      }
      size += result.bytesRead;
    }
    const after = await file.stat();
    if (
      size !== before.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ctimeMs !== after.ctimeMs
    ) {
      return invalidArchive();
    }
    return buffer.subarray(0, size);
  } finally {
    await file.close();
  }
}
/** 全部内容先校验，再写独立暂存目录；外部包从不执行脚本。 */
export async function extractPortablePackage(
  source: string,
  destination: string,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  const files = unpackPortableZip(await readArchive(source, signal));
  const entries = manifestOf(files['topos-package.json']);
  if (
    entries.length + 1 !== Object.keys(files).length ||
    new Set(entries.map((file) => file.path)).size !== entries.length
  ) {
    return invalidArchive();
  }
  for (const entry of entries) {
    const bytes = files[`payload/${entry.path}`];
    if (
      bytes === undefined ||
      bytes.length !== entry.bytes ||
      createHash('sha256').update(bytes).digest('hex') !== entry.sha256
    ) {
      return invalidArchive();
    }
  }
  await mkdir(destination, { mode: 0o700 });
  try {
    for (const entry of entries) {
      signal?.throwIfAborted();
      const target = path.join(destination, entry.path);
      await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
      await writeFile(target, files[`payload/${entry.path}`]!, { flag: 'wx', mode: 0o600 });
      if (entry.executable === true) {
        await chmod(target, 0o700);
      }
    }
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  }
}
