import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryCenter } from '@/ui/MemoryCenter.js';
import { memoryPort, record, snapshot } from '@/../test/ui/memory-fixture.js';
afterEach(cleanup);
const node = (selector: string) => {
  const found = document.querySelector(selector);
  if (found === null) {
    throw Error(selector);
  }
  return found as HTMLElement;
};
async function ready() {
  await waitFor(() => expect(document.querySelector('[data-memory-center]')).not.toBeNull());
}
it.each(['user', 'workspace'] as const)('新建与编辑%s记忆保留作用域、修订和标签', async (scope) => {
  const port = memoryPort();
  render(<MemoryCenter port={port} />);
  await ready();
  fireEvent.click(node(`[data-memory-create="${scope}"]`));
  expect(node('[data-memory-save]').hasAttribute('disabled')).toBe(true);
  fireEvent.change(node('[data-memory-editor-text]'), { target: { value: ' 新事实 ' } });
  fireEvent.change(node('[data-memory-editor-tags]'), { target: { value: 'alpha, beta' } });
  fireEvent.click(node('[data-memory-editor] [role=switch]'));
  fireEvent.click(node('[data-memory-save]'));
  await waitFor(() =>
    expect(port.create).toHaveBeenCalledWith({
      scope,
      recall: 'always',
      text: '新事实',
      tags: ['alpha', 'beta'],
    }),
  );
  await waitFor(() =>
    expect(document.querySelector('[data-memory-record="created"]')).not.toBeNull(),
  );
  fireEvent.click(node('[data-memory-edit="created"]'));
  fireEvent.change(node('[data-memory-editor-text]'), { target: { value: '修订' } });
  fireEvent.click(node('[data-memory-save]'));
  await waitFor(() =>
    expect(port.update).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'created', scope, revision: 1, text: '修订' }),
    ),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('[data-memory-record="created"]')).toHaveLength(1),
  );
});
it.each(['u', 'w'])('切换始终带入和删除记忆%s，操作只影响对应作用域', async (id) => {
  const port = memoryPort();
  render(<MemoryCenter port={port} />);
  await ready();
  fireEvent.click(node(`[data-memory-always="${id}"]`));
  await waitFor(() =>
    expect(port.update).toHaveBeenCalledWith(
      expect.objectContaining({ id, recall: id === 'u' ? 'always' : 'relevant' }),
    ),
  );
  const user = userEvent.setup();
  await user.click(node(`[data-memory-record="${id}"] [aria-label="删除记忆"]`));
  await user.click(node('.ant-popconfirm-buttons .ant-btn-primary'));
  await waitFor(() => expect(document.querySelector(`[data-memory-record="${id}"]`)).toBeNull());
  expect(port.remove).toHaveBeenCalledWith(expect.objectContaining({ id }));
  expect(document.querySelectorAll('[data-memory-record]')).toHaveLength(1);
});
it('载入失败可重试，未打开工作区明确禁用新建', async () => {
  const load = vi
    .fn()
    .mockRejectedValueOnce('offline')
    .mockResolvedValue({ ...snapshot, user: [], workspace: null });
  const port = memoryPort({ load });
  render(<MemoryCenter port={port} />);
  await waitFor(() => expect(document.querySelector('[data-memory-error]')).not.toBeNull());
  fireEvent.click(node('[data-memory-error] button'));
  await ready();
  expect(node('[data-memory-create="workspace"]').hasAttribute('disabled')).toBe(true);
  expect(document.querySelector('[data-memory-empty="user"]')).not.toBeNull();
});
it('读取修订历史与损坏文档提示，关闭后不留历史弹窗', async () => {
  const problem = {
    scope: 'user' as const,
    key: 'bad',
    code: 'corrupt-record' as const,
    message: 'bad',
  };
  const port = memoryPort({
    load: async () => ({ ...snapshot, recordProblems: [problem] }),
    history: async () => ({
      revisions: [{ operation: 'update', record, at: 2 }],
      problems: [problem],
    }),
  });
  render(<MemoryCenter port={port} />);
  await ready();
  expect(document.querySelector('[data-memory-record-problems="1"]')).not.toBeNull();
  fireEvent.click(node('[data-memory-record="u"] [aria-label="查看修订历史"]'));
  await waitFor(() => expect(document.querySelector('[data-memory-history="u"]')).not.toBeNull());
  expect(document.querySelector('[data-memory-history-problems="1"]')).not.toBeNull();
  fireEvent.click(node('.ant-modal-close'));
  await waitFor(() => expect(document.querySelector('[data-memory-history="u"]')).toBeNull());
});
it('候选支持接受与拒绝并重新读取权威快照，后台形成开关也回送', async () => {
  const proposals = [
    {
      id: 'a',
      operation: 'add' as const,
      status: 'pending' as const,
      reason: '依据',
      suggested: { text: '提案', tags: ['work'] },
    },
    {
      id: 'r',
      operation: 'remove' as const,
      status: 'pending' as const,
      reason: '依据',
      target: { id: 'u', scope: 'user' as const, expectedRevision: 1 },
    },
  ];
  const load = vi.fn(async () => ({
    ...snapshot,
    proposals,
    proposalProblems: [{ key: 'bad', code: 'corrupt-record' as const, message: 'bad' }],
  }));
  const port = memoryPort({ load });
  render(<MemoryCenter port={port} />);
  await ready();
  expect(document.querySelector('[data-memory-proposal-problems="1"]')).not.toBeNull();
  fireEvent.click(node('[data-memory-proposal="a"] .ant-btn-primary'));
  await waitFor(() => expect(port.review).toHaveBeenCalledWith('a', 'accept'));
  await ready();
  fireEvent.click(node('[data-memory-proposal="r"] button'));
  await waitFor(() => expect(port.review).toHaveBeenCalledWith('r', 'reject'));
  await ready();
  fireEvent.click(node('[data-memory-proposal-formation]'));
  await waitFor(() => expect(port.setProposalFormation).toHaveBeenCalledWith(true));
  expect(load).toHaveBeenCalledTimes(3);
});
it('编辑保存失败保留草稿，可取消，不会篡改既有记录', async () => {
  const port = memoryPort({
    update: vi.fn(async () => {
      throw Error('conflict');
    }),
  });
  render(<MemoryCenter port={port} />);
  await ready();
  fireEvent.click(node('[data-memory-edit="u"]'));
  fireEvent.change(node('[data-memory-editor-text]'), { target: { value: '未保存' } });
  fireEvent.click(node('[data-memory-save]'));
  await waitFor(() => expect(document.querySelector('[data-memory-save-error]')).not.toBeNull());
  expect(node('[data-memory-record="u"] [data-memory-text]').textContent).toBe(record.text);
  fireEvent.click(node('.ant-modal-close'));
  await waitFor(() => expect(document.querySelector('[data-memory-editor]')).toBeNull());
});
