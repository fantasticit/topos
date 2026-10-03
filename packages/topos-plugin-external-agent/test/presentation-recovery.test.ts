import { describe, expect, it, vi } from 'vitest';

import {
  readExternalHistory,
  recoverExternalPresentation,
  type ExternalTask,
  type TaskEvent,
  type TaskJournal,
} from '@/index.js';

it('历史读取跨过分页边界并包含尾部结果', async () => {
  const cursors: number[] = [];
  const source = Array.from({ length: 502 }, (_, index) => ({
    seq: index + 1,
    event: { kind: index === 501 ? 'result' : 'state', at: index } as TaskEvent,
  }));
  const journal = {
    async read(_task: ExternalTask, after = 0) {
      cursors.push(after);
      return source.filter((row) => row.seq > after).slice(0, 500);
    },
  } satisfies Pick<TaskJournal, 'read'>;

  const records = await readExternalHistory(journal, taskOf('task'));

  expect(records).toHaveLength(502);
  expect(records.at(-1)?.event.kind).toBe('result');
  expect(cursors).toEqual([0, 500, 502]);
});

describe('外部展示恢复编排', () => {
  it('只恢复已经结束的对话任务', async () => {
    const completed = taskOf('completed');
    const running = taskOf('running', 'running');
    const background = taskOf('background', 'completed', false);
    const manager = managerOf([completed, running, background]);
    const restoreVersions = vi.fn(async () => undefined);
    const restoreFiles = vi.fn(async () => undefined);

    await recoverExternalPresentation(manager as never, { restoreVersions, restoreFiles });

    expect(manager.recover).toHaveBeenCalledOnce();
    expect(restoreVersions).toHaveBeenCalledWith(completed);
    expect(restoreFiles).toHaveBeenCalledWith(completed, []);
    expect(restoreVersions).toHaveBeenCalledTimes(1);
  });

  it('一条任务恢复失败不会跳过后续任务，并把失败交给宿主日志口', async () => {
    const first = taskOf('first');
    const second = taskOf('second');
    const manager = managerOf([first, second]);
    const failure = new Error('RESTORE_FAILED');
    const restoreVersions = vi.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce(undefined);
    const restoreFiles = vi.fn(async () => undefined);
    const onFailure = vi.fn();

    await recoverExternalPresentation(
      manager as never,
      { restoreVersions, restoreFiles },
      onFailure,
    );

    expect(restoreVersions).toHaveBeenCalledTimes(2);
    expect(restoreFiles).toHaveBeenCalledWith(second, []);
    expect(onFailure).toHaveBeenCalledWith(first, failure);
  });
});

function taskOf(
  id: string,
  status: ExternalTask['status'] = 'completed',
  conversation = true,
): ExternalTask {
  return {
    userId: 'user',
    id,
    ownerSessionId: 'owner',
    sessionId: `session-${id}`,
    workspaceId: 'workspace',
    status,
    ...(conversation ? { delivery: 'conversation' as const } : {}),
    turns: [],
    task: '检查',
    profile: {
      id: 'claude',
      name: 'Claude Code',
      provider: 'claude',
      command: 'claude',
      enabled: true,
    },
    directory: { project: '/project', cwd: '/project' },
    permission: 'unrestricted-task',
    createdAt: 1,
    updatedAt: 1,
    revision: 1,
    queue: [],
  };
}

function managerOf(tasks: readonly ExternalTask[]) {
  return {
    recover: vi.fn(async () => undefined),
    repository: {
      list: vi.fn(async () => tasks),
      patch: vi.fn(async () => undefined),
    },
    options: {
      docs: {},
      journal: {
        readAll: vi.fn(async () => []),
        read: vi.fn(async () => []),
        result: vi.fn(async () => ({ locator: 'blob', bytes: 0 })),
      },
    },
  };
}
