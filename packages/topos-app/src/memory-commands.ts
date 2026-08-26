import type { HostBridge } from './host-bridge.js';

export type PersistentMemoryScope = 'user' | 'workspace';

export interface EditableMemoryRecord {
  readonly id: string;
  readonly scope: PersistentMemoryScope;
  readonly text: string;
  readonly tags?: readonly string[] | undefined;
  readonly source?: 'model' | 'user' | undefined;
  readonly at?: number | undefined;
}

export interface MemorySnapshot {
  readonly user: readonly EditableMemoryRecord[];
  /** `null` 表示尚未打开工作区，不是“这个工作区没有记忆”。 */
  readonly workspace: readonly EditableMemoryRecord[] | null;
}

function malformedReply(): Error {
  return new Error(
    '后台服务返回的记忆数据格式无法识别，本页无法呈现。' +
      '这通常是应用与后台服务版本不一致所致：请重启应用；若仍未恢复，请更新到最新版本。',
  );
}

function recordOf(value: unknown): EditableMemoryRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw malformedReply();
  }
  const body = value as Record<string, unknown>;
  if (
    typeof body.id !== 'string' ||
    typeof body.text !== 'string' ||
    (body.scope !== 'user' && body.scope !== 'workspace')
  ) {
    throw malformedReply();
  }
  const tags = body.tags;
  if (tags !== undefined && (!Array.isArray(tags) || tags.some((tag) => typeof tag !== 'string'))) {
    throw malformedReply();
  }
  const source = body.source;
  if (source !== undefined && source !== 'model' && source !== 'user') {
    throw malformedReply();
  }
  return {
    id: body.id,
    scope: body.scope,
    text: body.text,
    ...(tags === undefined ? {} : { tags: tags as string[] }),
    ...(source === undefined ? {} : { source }),
    ...(typeof body.at === 'number' && Number.isFinite(body.at) ? { at: body.at } : {}),
  };
}

function recordsOf(value: unknown): readonly EditableMemoryRecord[] {
  if (!Array.isArray(value)) {
    throw malformedReply();
  }
  return value.map(recordOf);
}

export async function readMemorySnapshot(
  bridge: HostBridge,
  workspaceId: string,
): Promise<MemorySnapshot> {
  const user = bridge
    .call('memory.list', {
      scope: 'user',
      ...(workspaceId === '' ? {} : { workspaceId }),
    })
    .then(recordsOf);
  const workspace =
    workspaceId === ''
      ? Promise.resolve(null)
      : bridge.call('memory.list', { scope: 'workspace', workspaceId }).then(recordsOf);
  const [userRecords, workspaceRecords] = await Promise.all([user, workspace]);
  return { user: userRecords, workspace: workspaceRecords };
}

export async function updateMemory(
  bridge: HostBridge,
  workspaceId: string,
  draft: {
    readonly id: string;
    readonly scope: PersistentMemoryScope;
    readonly text: string;
    readonly tags: readonly string[];
  },
): Promise<EditableMemoryRecord> {
  return recordOf(
    await bridge.call('memory.update', {
      ...draft,
      ...(workspaceId === '' ? {} : { workspaceId }),
    }),
  );
}
