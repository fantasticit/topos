import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProcessContext, openWorkspaceContext } from '@topos/core';
import { expect, it } from 'vitest';
import { createMemoryProposalRepository } from '@/proposals';
import { createMemoryRepository } from '@/repository';
import { runMemoryControl } from '@/node/control';
import type { MemoryRecord } from '@/types';

it('工作区记忆控制面贯通增改查删、历史、候选与乐观并发边界', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-memory-control-wire-'));
  const process = createProcessContext({ home });
  const workspace = await openWorkspaceContext(process, {
    userId: 'local',
    workspaceId: 'default',
    createIfMissing: true,
  });
  const context = {
    process,
    adapters: {
      host: {
        userId: 'local',
        selectedWorkspaceId: 'default',
        openWorkspace: async () => workspace,
      },
    },
  };
  const call = (method: string, params: Record<string, unknown> = {}) =>
    runMemoryControl(context, method, { scope: 'workspace', ...params });
  try {
    const created = (await call('create', {
      text: 'Searchable fact',
      tags: [' project '],
      recall: 'always',
    })) as MemoryRecord;
    expect(created.tags).toEqual(['project']);
    expect(await call('list', { includeProblems: true })).toMatchObject({
      records: [{ id: created.id }],
      problems: [],
    });
    expect(await call('search', { query: 'Searchable', limit: 1 })).toMatchObject([
      { id: created.id },
    ]);
    expect(await call('search', { query: 'Searchable', includeProblems: true })).toMatchObject({
      records: [{ id: created.id }],
    });
    const updated = (await call('update', {
      id: created.id,
      text: 'Updated fact',
      tags: [],
      recall: 'relevant',
      expectedRevision: created.revision,
    })) as MemoryRecord;
    expect(updated.revision).toBe(created.revision + 1);
    expect(await call('history', { id: created.id })).toMatchObject({
      revisions: expect.any(Array),
      problems: [],
    });
    await expect(
      call('update', { id: created.id, expectedRevision: created.revision, text: 'stale' }),
    ).rejects.toMatchObject({ code: 'MEMORY_REVISION_CONFLICT' });
    const invalid: readonly [string, Record<string, unknown>, string][] = [
      ['list', { scope: 'session' }, 'MEMORY_SCOPE_NOT_PERSISTENT'],
      ['list', { workspaceId: '' }, 'INVALID_PARAMS'],
      ['create', { text: '' }, 'INVALID_PARAMS'],
      ['create', { text: 'x', recall: 'never' }, 'INVALID_PARAMS'],
      ['create', { text: 'x', tags: [2] }, 'INVALID_PARAMS'],
      ['search', { query: 'fact', limit: 0 }, 'INVALID_PARAMS'],
      ['update', { id: 'missing', expectedRevision: 1 }, 'MEMORY_NOT_FOUND'],
      ['update', { id: created.id }, 'INVALID_PARAMS'],
      ['remove', { id: created.id }, 'INVALID_PARAMS'],
      ['proposals-list', { status: 'bad' }, 'INVALID_PARAMS'],
      ['unknown', { id: created.id }, 'METHOD_NOT_FOUND'],
    ];
    for (const [method, params, code] of invalid) {
      await expect(call(method, params)).rejects.toMatchObject({ code });
    }
    const repository = createMemoryRepository({
      docs: process.docs,
      userMemoryDir: process.layout.user('local').memoryDir,
      workspaceId: 'default',
      workspaceMemoryDir: workspace.scope.paths.memory,
    });
    const proposals = createMemoryProposalRepository({
      docs: process.docs,
      repository,
      dir: `${workspace.scope.paths.memory}/proposals`,
    });
    const input = {
      operation: 'add' as const,
      suggested: { scope: 'workspace' as const, text: 'Candidate fact' },
      reason: 'Evidence',
      source: { sessionId: 'one', runId: 'run', fromSeq: 1, toSeq: 2, promptVersion: '1' },
    };
    const accepted = await proposals.create(input);
    const rejected = await proposals.create({
      ...input,
      suggested: { ...input.suggested, text: 'Other fact' },
    });
    expect(await call('proposals-list')).toMatchObject({ proposals: expect.any(Array) });
    expect(await call('proposals-accept', { id: accepted.id })).toMatchObject({
      status: 'accepted',
    });
    expect(await call('proposals-reject', { id: rejected.id })).toMatchObject({
      status: 'rejected',
    });
    expect(await call('remove', { id: created.id, expectedRevision: updated.revision })).toEqual({
      removed: true,
    });
  } finally {
    workspace.dispose();
    process.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
