import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, rm, chmod, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { x } from 'tar';
import { meetingRelease, MEETING_VERSION, meetingArchive } from './release.js';
import { runMeeting } from './process.js';

const installs = new Map<string, Promise<string>>();
export async function ensureMeeting(
  root: string,
  signal: AbortSignal,
  reader: () => Promise<Uint8Array> = () => readFile(meetingArchive()),
): Promise<string> {
  const current = installs.get(root);
  if (current) {
    await current;
    signal.throwIfAborted();
    return ensureMeeting(root, signal, reader);
  }
  const pending = install(root, signal, reader);
  installs.set(root, pending);
  try {
    return await pending;
  } finally {
    if (installs.get(root) === pending) {
      installs.delete(root);
    }
  }
}
export function installedMeeting(root: string): string {
  return join(root, 'tmeet', MEETING_VERSION, meetingRelease().binary);
}
async function install(
  root: string,
  signal: AbortSignal,
  reader: () => Promise<Uint8Array>,
): Promise<string> {
  const release = meetingRelease();
  const destination = join(root, 'tmeet', MEETING_VERSION);
  const binary = installedMeeting(root);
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
    const archive = Buffer.from(await reader());
    signal.throwIfAborted();
    if (archive.length > 128 * 1024 * 1024) {
      throw new Error('腾讯会议组件大小异常。');
    }
    if (createHash('sha256').update(archive).digest('hex') !== release.checksum) {
      throw new Error('腾讯会议组件完整性校验失败，请重新安装应用后重试。');
    }
    const path = join(temporary, 'release.tar.gz');
    await writeFile(path, archive, { mode: 0o600 });
    await x({
      file: path,
      cwd: temporary,
      strict: true,
      strip: 2,
      filter: (path, entry) =>
        path === `package/dist/${release.binary}` && 'type' in entry && entry.type === 'File',
    });
    await rm(path);
    await chmod(join(temporary, release.binary), 0o700);
    await verify(join(temporary, release.binary), temporary, signal);
    signal.throwIfAborted();
    await mkdir(join(root, 'tmeet'), { recursive: true, mode: 0o700 });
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
  const content = await readFile(binary);
  if (createHash('sha256').update(content).digest('hex') !== meetingRelease().binaryChecksum) {
    throw new Error('腾讯会议组件完整性校验失败。');
  }
  const version = await runMeeting(['--version'], { binary, directory, signal, timeout: 10_000 });
  if (version.trim() !== `tmeet version v${MEETING_VERSION}`) {
    throw new Error('腾讯会议组件版本不匹配，请重新安装。');
  }
}
