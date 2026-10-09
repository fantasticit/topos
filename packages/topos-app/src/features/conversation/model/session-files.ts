import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import type { TranscriptFileRecord } from '@/features/conversation/model/transcript/transcript-files.js';

/**
 * 转录回放补行要的那几格（硬切 C3b）：转录只认通用文件记录，资料库那张表的形状停在
 * 这一层。C3c 起组合根改读通用文件来源，这一步随之换掉。
 */
export function transcriptFilesOf(
  library: readonly LibraryRow[],
  sessionId: string | null,
): readonly TranscriptFileRecord[] {
  return sessionArtifactsOf(library, sessionId).map((item) => ({
    id: item.id,
    name: item.name,
    bytes: item.bytes,
    ...(item.runId === undefined ? {} : { runId: item.runId }),
  }));
}

export function sessionFilesOf(
  library: readonly LibraryRow[],
  sessionId: string | null,
): readonly { id: string; name: string }[] {
  return sessionArtifactsOf(library, sessionId).map((item) => ({ id: item.id, name: item.name }));
}

/**
 * 这一会话该画在转录里的产物。
 *
 * 同一内容经常走两条发布路：`artifact_publish` 用一份给人看的名字，约定输出目录
 * 再按文件名（带着 `.md`）收录一次。两条记录字节数一样、名字只差后缀，并排出来
 * 像两份东西。按「字节 + 去后缀名」收成一条，短的那个名字优先（那是人起的）。
 */
export function sessionArtifactsOf(
  library: readonly LibraryRow[],
  sessionId: string | null,
): readonly LibraryRow[] {
  if (sessionId === null || sessionId === '') {
    return [];
  }
  return uniqueSessionContent(library.filter((item) => item.sessionId === sessionId));
}

function uniqueSessionContent(items: readonly LibraryRow[]): readonly LibraryRow[] {
  const kept: LibraryRow[] = [];
  const at = new Map<string, number>();
  for (const item of items) {
    const key = `${item.bytes}:${stemOf(item.name)}`;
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
