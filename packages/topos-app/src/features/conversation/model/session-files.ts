import type { FileEntry } from '@/features/file-sources/model/index.js';
import type { TranscriptFileRecord } from '@/features/conversation/model/transcript/transcript-files.js';

/**
 * 转录回放补行要的那几格：转录只认通用文件记录（带 owner——补行与实时行按 (owner, id)
 * 去重，硬切 C3c），通用文件来源的条目形状停在这一层。
 */
export function transcriptFilesOf(
  files: readonly FileEntry[],
  sessionId: string | null,
): readonly TranscriptFileRecord[] {
  // 时间顺序由升序排序保证；反转后稳定排序，尽量还原当前已知来源在同一时间戳下的写入顺序。
  return [...sessionArtifactsOf(files, sessionId)]
    .reverse()
    .sort((left, right) => left.updatedAt - right.updatedAt)
    .map((item) => ({
      owner: item.owner,
      id: item.id,
      name: item.name,
      ...(item.bytes === undefined ? {} : { bytes: item.bytes }),
      ...(item.runId === undefined ? {} : { runId: item.runId }),
    }));
}

export function sessionFilesOf(
  files: readonly FileEntry[],
  sessionId: string | null,
): readonly { id: string; name: string }[] {
  return sessionArtifactsOf(files, sessionId).map((item) => ({ id: item.id, name: item.name }));
}

/**
 * 这一会话该画在转录里的产物。
 *
 * 同一内容经常走两条发布路：来源用一份给人看的名字发布一次，约定输出目录
 * 再按文件名（带着 `.md`）收录一次。两条记录字节数一样、名字只差后缀，并排出来
 * 像两份东西。按「字节 + 去后缀名」收成一条，短的那个名字优先（那是人起的）。
 */
export function sessionArtifactsOf(
  files: readonly FileEntry[],
  sessionId: string | null,
): readonly FileEntry[] {
  if (sessionId === null || sessionId === '') {
    return [];
  }
  return uniqueSessionContent(files.filter((item) => item.sessionId === sessionId));
}

function uniqueSessionContent(items: readonly FileEntry[]): readonly FileEntry[] {
  const kept: FileEntry[] = [];
  const at = new Map<string, number>();
  for (const item of items) {
    const key = `${item.owner}\u0000${String(item.bytes)}:${stemOf(item.name)}`;
    const index = at.get(key);
    if (index === undefined) {
      at.set(key, kept.length);
      kept.push(item);
      continue;
    }
    const current = kept[index];
    if (current !== undefined && prefersName(item.name, current.name)) {
      kept[index] = item;
    }
  }
  return kept;
}

function stemOf(name: string): string {
  const base = name.replaceAll('\\', '/');
  const slash = base.lastIndexOf('/');
  const file = slash === -1 ? base : base.slice(slash + 1);
  const dot = file.lastIndexOf('.');
  return dot <= 0 ? file : file.slice(0, dot);
}

function prefersName(candidate: string, current: string): boolean {
  return candidate.length < current.length;
}
