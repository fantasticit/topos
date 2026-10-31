import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, rm, chmod, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { larkRelease, LARK_VERSION } from './release.js';
import { runLark } from './process.js';

const installs = new Map<string, Promise<string>>();
export async function ensureLark(
  root: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  const current = installs.get(root);
  if (current) {
    await current;
    signal.throwIfAborted();
    return ensureLark(root, signal, fetcher);
  }
  const pending = install(root, signal, fetcher);
  installs.set(root, pending);
  try {
    return await pending;
  } finally {
    if (installs.get(root) === pending) {
      installs.delete(root);
    }
  }
}
export function installedLark(root: string): string {
  return join(root, 'lark-cli', LARK_VERSION, larkRelease().binary);
}
async function install(root: string, signal: AbortSignal, fetcher: typeof fetch): Promise<string> {
  const release = larkRelease();
  const destination = join(root, 'lark-cli', LARK_VERSION);
  const binary = installedLark(root);
  try {
    await stat(binary);
    await verify(binary, destination, signal);
    return binary;
  } catch {
    signal.throwIfAborted();
  }
  const temporary = `${destination}-${randomUUID()}`;
  await mkdir(temporary, { recursive: true, mode: 0o700 });
  try {
    const response = await fetcher(release.url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(180_000)]),
    });
    if (!response.ok || !response.body) {
      throw new Error('飞书组件下载失败，请检查网络后重试。');
    }
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > 128 * 1024 * 1024) {
        throw new Error('飞书组件下载大小异常。');
      }
      chunks.push(chunk);
    }
    const archive = Buffer.concat(chunks);
    if (createHash('sha256').update(archive).digest('hex') !== release.checksum) {
      throw new Error('飞书组件完整性校验失败，请重新下载。');
    }
    if (release.name.endsWith('.zip')) {
      const { unzipSync } = await import('fflate');
      const files = unzipSync(archive, { filter: (entry) => entry.name === release.binary });
      if (!files[release.binary]) {
        throw new Error('飞书组件安装包缺少可执行文件。');
      }
      await writeFile(join(temporary, release.binary), files[release.binary]!, { mode: 0o700 });
    } else {
      const path = join(temporary, 'release.tar.gz');
      await writeFile(path, archive, { mode: 0o600 });
      const { x } = await import('tar');
      await x({
        file: path,
        cwd: temporary,
        strict: true,
        filter: (path, entry) =>
          path === release.binary && 'type' in entry && entry.type === 'File',
      });
      await rm(path);
    }
    await chmod(join(temporary, release.binary), 0o700);
    await verify(join(temporary, release.binary), temporary, signal);
    signal.throwIfAborted();
    await mkdir(join(root, 'lark-cli'), { recursive: true, mode: 0o700 });
    const previous = `${destination}-previous-${randomUUID()}`;
    let backedUp = false;
    try {
      await rename(destination, previous);
      backedUp = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
    try {
      await rename(temporary, destination);
    } catch (error) {
      if (backedUp) {
        await rename(previous, destination);
      }
      throw error;
    }
    if (backedUp) {
      await rm(previous, { recursive: true, force: true });
    }
    return binary;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
async function verify(binary: string, directory: string, signal: AbortSignal): Promise<void> {
  await readFile(binary);
  const version = await runLark(['--version'], { binary, directory, signal, timeout: 10_000 });
  if (version.trim() !== `lark-cli version ${LARK_VERSION}`) {
    throw new Error('飞书组件版本不匹配，请重新安装。');
  }
}
