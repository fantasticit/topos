/**
 * 渲染缓存的磁盘布局与回收（design §五）。
 *
 * ```
 * <cacheRoot>/
 *   pdf/<源摘要>@<LibreOffice 版本>.pdf      源文档转出来的 PDF（预览与工具共用）
 *   <pdf 摘要>/meta.json                      { totalPages }
 *   <pdf 摘要>/<长边>/page-<n>.png             页图
 *   jobs/                                     转换作业目录（用完即删，不计入回收）
 * ```
 *
 * 内容寻址：源文件一改摘要就变，不会读到旧图。回收按条目（一个 PDF 文件或一个摘要目录）
 * 的最后使用时间，总量超上限时从最久没用的删起；刚用过的那一条永不在本轮被删。
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const JOBS_DIRNAME = 'jobs';
export const PDF_DIRNAME = 'pdf';
export const META_FILENAME = 'meta.json';
export const DEFAULT_MAX_CACHE_BYTES = 512 * 1024 * 1024;

export function sha256Of(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export async function readIfExists(file: string): Promise<Uint8Array | undefined> {
  try {
    return new Uint8Array(await readFile(file));
  } catch {
    return undefined;
  }
}

/** 先写临时名再改名：读方要么读不到，要么读到完整的一份。 */
export async function writeAtomically(file: string, bytes: Uint8Array | string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  // 同一进程同一毫秒里两个写者（预览与工具并发写同一份页图）不能撞上同一个临时名。
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, bytes);
  await rename(temporary, file);
}

/** PNG 头里的宽高（IHDR 紧跟签名）；不是 PNG 答 `undefined`。 */
export function pngSizeOf(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.length < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50) {
    return undefined;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

export async function touch(target: string): Promise<void> {
  const now = new Date();
  await utimes(target, now, now).catch(() => undefined);
}

interface CacheEntry {
  readonly path: string;
  readonly bytes: number;
  readonly usedAt: number;
}

/** 摘要目录记在 `meta.json` 里的字节数（渲染器每写一批页图就累加）；读不到按 0 算。 */
async function recordedBytesOf(dir: string): Promise<number> {
  const meta = await readIfExists(path.join(dir, META_FILENAME));
  if (meta === undefined) {
    return 0;
  }
  try {
    const bytes = (JSON.parse(new TextDecoder().decode(meta)) as { bytes?: unknown }).bytes;
    return typeof bytes === 'number' ? bytes : 0;
  } catch {
    return 0;
  }
}

/**
 * 回收候选：`pdf/` 下每个文件、每个摘要目录。**只 stat 这一层**——摘要目录的大小取它
 * `meta.json` 里记的数，不递归 stat 每张页图（缓存满了时那是成千上万次系统调用）。
 */
async function entriesOf(root: string): Promise<CacheEntry[]> {
  const top = await readdir(root).catch(() => [] as string[]);
  const pdfDir = path.join(root, PDF_DIRNAME);
  const pdfs = (await readdir(pdfDir).catch(() => [] as string[])).map((name) =>
    path.join(pdfDir, name),
  );
  const dirs = top
    .filter((name) => name !== JOBS_DIRNAME && name !== PDF_DIRNAME)
    .map((name) => path.join(root, name));
  const out: CacheEntry[] = [];
  for (const target of pdfs) {
    const info = await stat(target).catch(() => undefined);
    if (info !== undefined) {
      out.push({ path: target, bytes: info.size, usedAt: info.mtimeMs });
    }
  }
  for (const target of dirs) {
    const info = await stat(target).catch(() => undefined);
    if (info?.isDirectory() === true) {
      out.push({ path: target, bytes: await recordedBytesOf(target), usedAt: info.mtimeMs });
    }
  }
  return out;
}

/** 最近这么久之内写过或用过的条目不回收：它可能正被另一个渲染读着。 */
export const RECENT_GRACE_MS = 10 * 60 * 1000;

/**
 * 总量超上限就从最久没用的删起；`keep` 里的与最近 {@link RECENT_GRACE_MS} 内用过的本轮不删。
 * 返回删掉的路径。
 */
export async function pruneCache(
  root: string,
  maxBytes: number,
  keep: ReadonlySet<string>,
  now: number = Date.now(),
): Promise<readonly string[]> {
  const entries = await entriesOf(root);
  let total = entries.reduce((sum, entry) => sum + entry.bytes, 0);
  const removed: string[] = [];
  for (const entry of [...entries].sort((left, right) => left.usedAt - right.usedAt)) {
    if (total <= maxBytes) {
      break;
    }
    if (keep.has(entry.path) || now - entry.usedAt < RECENT_GRACE_MS) {
      continue;
    }
    await rm(entry.path, { recursive: true, force: true });
    total -= entry.bytes;
    removed.push(entry.path);
  }
  return removed;
}
