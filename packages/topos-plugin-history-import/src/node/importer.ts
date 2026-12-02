import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { HISTORY_SOURCES, normalizeHistory, type NormalizedHistory } from './adapters.js';
export interface HistoryPublisher {
  publish(
    history: NormalizedHistory,
    provenance: { sourceId: string; digest: string },
    requestId: string,
    signal?: AbortSignal,
  ): Promise<{ sessionId: string }>;
}
interface Candidate {
  id: string;
  sourceId: string;
  file: string;
  bytes: number;
  mtime: number;
}
async function read(file: string, signal?: AbortSignal) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size > 32 * 1024 * 1024) {
      throw new Error('来源文件超出当前 32 MiB 读取范围。');
    }
    const buffer = Buffer.alloc(before.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      signal?.throwIfAborted();
      const chunk = await handle.read(
        buffer,
        offset,
        Math.min(64 * 1024, buffer.length - offset),
        null,
      );
      if (!chunk.bytesRead) {
        break;
      }
      offset += chunk.bytesRead;
    }
    const after = await handle.stat();
    const current = await lstat(file);
    if (
      (await realpath(file)) !== file ||
      before.ino !== current.ino ||
      before.dev !== current.dev
    ) {
      throw new Error('来源路径已变化，请重新扫描。');
    }
    if (
      offset !== before.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ctimeMs !== after.ctimeMs
    ) {
      throw new Error('来源在读取期间变化，请重新扫描。');
    }
    return buffer.subarray(0, offset);
  } finally {
    await handle.close();
  }
}
export class HistoryImporter {
  private operation = new AbortController();
  private readonly candidates = new Map<string, Candidate>();
  private readonly previews = new Map<
    string,
    { candidate: Candidate; digest: string; history: NormalizedHistory }
  >();
  constructor(private readonly publisher?: HistoryPublisher) {}
  async scan(sourceId: string, directory: string, signal?: AbortSignal) {
    this.operation.abort();
    this.operation = new AbortController();
    const operation = this.operation;
    this.candidates.clear();
    this.previews.clear();
    signal = AbortSignal.any([this.operation.signal, ...(signal ? [signal] : [])]);
    const descriptor = HISTORY_SOURCES.find((entry) => entry.id === sourceId);
    if (!descriptor || descriptor.availability !== 'available') {
      throw new Error('当前来源格式尚未适配。');
    }
    if (!path.isAbsolute(directory) || !(await lstat(directory)).isDirectory()) {
      throw new Error('请选择明确授权的本机目录。');
    }
    const root = await realpath(directory);
    const items: { id: string; sourceId: string; name: string; bytes: number }[] = [];
    let examined = 0;
    const walk = async (dir: string, depth: number): Promise<void> => {
      signal?.throwIfAborted();
      if (depth > 8) {
        throw new Error('扫描层级超过上限，请选择更具体的目录。');
      }
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        if (++examined > 10_000) {
          throw new Error('扫描条目超过上限，请缩小范围。');
        }
        signal?.throwIfAborted();
        const file = path.join(dir, entry.name);
        if (entry.isDirectory() && !['subagents', 'node_modules', '.git'].includes(entry.name)) {
          await walk(file, depth + 1);
        }
        if (
          !entry.isFile() ||
          !(sourceId === 'gemini'
            ? /^session-.*\.json$/u.test(entry.name)
            : entry.name.endsWith('.jsonl'))
        ) {
          continue;
        }
        const info = await lstat(file);
        signal?.throwIfAborted();
        const id = randomUUID();
        this.candidates.set(id, { id, sourceId, file, bytes: info.size, mtime: info.mtimeMs });
        items.push({ id, sourceId, name: entry.name, bytes: info.size });
      }
    };
    try {
      await walk(root, 0);
    } catch (error) {
      if (this.operation === operation) {
        this.candidates.clear();
      }
      throw error;
    }
    return { sourceId, items, phase: items.length ? 'ready' : 'empty' };
  }
  async preview(candidateId: string, signal?: AbortSignal) {
    signal = AbortSignal.any([this.operation.signal, ...(signal ? [signal] : [])]);
    const candidate = this.candidates.get(candidateId);
    if (!candidate) {
      throw new Error('扫描候选已失效，请重新扫描。');
    }
    const bytes = await read(candidate.file, signal);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const lines =
      candidate.sourceId === 'gemini' ? [text] : text.split('\n').filter((line) => line.trim());
    if (lines.some((line) => Buffer.byteLength(line) > 4 * 1024 * 1024) || lines.length > 10_000) {
      throw new Error('历史记录超过单行或条目上限。');
    }
    const history = normalizeHistory(
      candidate.sourceId,
      lines.map((line) => JSON.parse(line)),
    );
    const digest = createHash('sha256').update(bytes).digest('hex');
    const previewId = randomUUID();
    signal.throwIfAborted();
    this.previews.set(previewId, { candidate, digest, history });
    while (this.previews.size > 20) {
      this.previews.delete(this.previews.keys().next().value!);
    }
    return {
      previewId,
      digest,
      history: structuredClone(history),
      publisher: this.publisher ? 'available' : 'unavailable',
    };
  }
  async commit(previewId: string, requestId: string, signal?: AbortSignal) {
    signal = AbortSignal.any([this.operation.signal, ...(signal ? [signal] : [])]);
    const preview = this.previews.get(previewId);
    if (!preview) {
      throw new Error('导入预览已失效，请重新预览。');
    }
    if (!this.publisher) {
      throw new Error('任务种子发布能力尚未连接，历史未导入。');
    }
    const bytes = await read(preview.candidate.file, signal);
    if (createHash('sha256').update(bytes).digest('hex') !== preview.digest) {
      throw new Error('来源已变化，请重新预览后确认。');
    }
    signal?.throwIfAborted();
    return this.publisher.publish(
      preview.history,
      { sourceId: preview.candidate.sourceId, digest: preview.digest },
      requestId,
      signal,
    );
  }
  cancel() {
    this.operation.abort();
    this.candidates.clear();
    this.previews.clear();
    return { phase: 'cancelled' };
  }
}
