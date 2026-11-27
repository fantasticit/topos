// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useSkillDocument } from '@/surface/use-skill-document.js';
import type { LibraryCall } from '@/surface/library-client.js';

const resource = { kind: 'local', origin: 'user', name: 'guide' } as const;
function service() {
  const writes: Record<string, unknown>[] = [];
  const call = vi.fn(async (method: string, params: Record<string, unknown> = {}) => {
    if (method === 'skill.document.list') {
      return { main: 'SKILL.md', files: [] };
    }
    if (method === 'skill.document.read') {
      return { path: params.path ?? 'SKILL.md', revision: 'v1', body: 'original', editable: true };
    }
    if (method === 'skill.reader.get') {
      return {};
    }
    writes.push({ method, ...params });
    return {};
  });
  return { call: call as LibraryCall, mock: call, writes };
}
it('保存等待草稿落盘，携带所读修订，成功后才清除草稿', async () => {
  const server = service();
  const { result } = renderHook(() => useSkillDocument(server.call, resource));
  await waitFor(() => expect(result.current.document?.revision).toBe('v1'));
  act(() => {
    result.current.setEditing(true);
    result.current.update('changed');
  });
  await act(() => result.current.save());
  expect(server.writes.map((row) => row.method)).toEqual([
    'skill.reader.put',
    'skill.document.write',
    'skill.reader.discard',
  ]);
  expect(server.writes[1]).toMatchObject({
    resource,
    baseRevision: 'v1',
    body: 'changed',
    path: 'SKILL.md',
  });
});
it('修订冲突保留编辑内容与草稿，不清除草稿或退出编辑', async () => {
  const server = service();
  server.mock.mockImplementation(async (method) => {
    if (method === 'skill.document.read') {
      return { path: 'SKILL.md', revision: 'v1', body: 'original', editable: true };
    }
    if (method === 'skill.document.write') {
      throw new Error('conflict');
    }
    return {};
  });
  const { result } = renderHook(() => useSkillDocument(server.call, resource));
  await waitFor(() => expect(result.current.document?.revision).toBe('v1'));
  act(() => {
    result.current.setEditing(true);
    result.current.update('keep');
  });
  await act(async () => {
    await expect(result.current.save()).rejects.toThrow();
  });
  expect(result.current.body).toBe('keep');
  expect(result.current.editing).toBe(true);
  expect(server.mock.mock.calls.some(([method]) => method === 'skill.reader.discard')).toBe(false);
});
it('切换文件后，迟到的旧正文不会覆盖当前文件', async () => {
  let resolveOld!: (value: unknown) => void;
  const old = new Promise((resolve) => {
    resolveOld = resolve;
  });
  const call: LibraryCall = async function <T>(
    method: string,
    params: Record<string, unknown> = {},
  ) {
    if (method === 'skill.document.read' && params.path === undefined) {
      return (await old) as T;
    }
    if (method === 'skill.document.read') {
      return { path: params.path, body: 'new', revision: 'new', editable: false } as T;
    }
    return {} as T;
  };
  const { result } = renderHook(() => useSkillDocument(call, resource));
  act(() => result.current.setPath('notes.md'));
  await waitFor(() => expect(result.current.document?.path).toBe('notes.md'));
  await act(async () => {
    resolveOld({ path: 'SKILL.md', body: 'late', revision: 'old' });
    await old;
  });
  expect(result.current.body).toBe('new');
});

it('草稿状态区分未修改、保存失败和最新输入已落盘，成功后清除旧失败', async () => {
  const server = service();
  const original = server.mock.getMockImplementation()!;
  let attempts = 0;
  server.mock.mockImplementation(async (method, params) => {
    if (method === 'skill.reader.put' && ++attempts === 1) {
      throw new Error('不可写');
    }
    return original(method, params);
  });
  const { result } = renderHook(() => useSkillDocument(server.call, resource));
  await waitFor(() => expect(result.current.document?.revision).toBe('v1'));
  expect(result.current.draftStatus).toBe('idle');
  act(() => {
    result.current.setEditing(true);
    result.current.update('first');
  });
  await waitFor(() => expect(result.current.draftStatus).toBe('failed'));
  act(() => result.current.update('latest'));
  await waitFor(() => expect(result.current.draftStatus).toBe('saved'));
  expect(result.current.error).toBeUndefined();
  await act(() => result.current.discard());
  expect(result.current.draftStatus).toBe('idle');
});
