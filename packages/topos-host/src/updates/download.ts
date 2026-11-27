import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { checksumFor, type ReleaseCandidate } from './releases.js';
export type ReleaseFetch = (url: string, init: RequestInit) => Promise<Response>;
export async function releaseResponse(fetcher: ReleaseFetch, url: string, timeout = 30000) {
  let response: Response;
  try {
    response = await fetcher(url, {
      signal: AbortSignal.timeout(timeout),
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Topos-Desktop' },
    });
  } catch {
    throw new Error('无法连接更新服务器，请检查网络后点击「重新检查」。');
  }
  if (response.status === 403 || response.status === 429) {
    throw new Error('GitHub 请求受限，请稍后点击「重新检查」。');
  }
  if (!response.ok) {
    throw new Error(`更新请求未完成（HTTP ${response.status}），请检查网络后重试。`);
  }
  return response;
}
export async function boundedText(response: Response, limit: number): Promise<string> {
  if (!response.body) {
    throw new Error('更新响应为空，请重试。');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) {
        break;
      }
      size += next.value.byteLength;
      if (size > limit) {
        throw new Error('更新响应超过允许大小，请稍后重试。');
      }
      chunks.push(next.value);
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    await reader.cancel();
  }
}
/** 临时文件独占创建；校验通过前没有可执行的最终文件，也不覆盖用户已有下载。 */
export async function downloadRelease(
  fetcher: ReleaseFetch,
  candidate: ReleaseCandidate,
  directory: string,
  progress: (received: number, total: number) => void,
): Promise<string> {
  if (!candidate.asset || !candidate.checksums) {
    throw new Error('此发行缺少安装包或校验清单，请重新检查更新。');
  }
  const asset = candidate.asset;
  const checksumResponse = await releaseResponse(fetcher, candidate.checksums.url);
  const expected = checksumFor(await boundedText(checksumResponse, 1024 * 1024), asset.name);
  if (asset.size > 2 * 1024 ** 3) {
    throw new Error('安装包超过允许大小，请从仓库手动下载。');
  }
  await mkdir(directory, { recursive: true });
  const id = randomUUID();
  const temporary = join(directory, `.${asset.name}-${id}.part`);
  const destination = join(directory, `${id.slice(0, 8)}-${asset.name}`);
  const file = await open(temporary, 'wx', 0o600);
  try {
    const response = await releaseResponse(fetcher, asset.url, 30 * 60 * 1000);
    if (!response.body) {
      throw new Error('下载内容为空，请重试。');
    }
    const reader = response.body.getReader();
    const hash = createHash('sha256');
    let received = 0;
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) {
          break;
        }
        received += next.value.byteLength;
        if (received > asset.size) {
          throw new Error('下载大小与发行声明不符，请重新检查。');
        }
        hash.update(next.value);
        await file.writeFile(next.value);
        progress(received, asset.size);
      }
    } finally {
      await reader.cancel();
    }
    if (received !== asset.size || hash.digest('hex') !== expected) {
      throw new Error('安装包 SHA256 校验失败，文件已丢弃。请重新检查并下载。');
    }
    await file.sync();
    await file.close();
    await rename(temporary, destination);
    return destination;
  } finally {
    await file.close();
    await rm(temporary, { force: true });
  }
}
