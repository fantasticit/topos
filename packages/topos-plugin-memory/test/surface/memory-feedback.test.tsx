// @vitest-environment jsdom
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryCenter } from '@/surface/ui/MemoryCenter.js';
import type { MemorySnapshot } from '@/surface/model/memory-types.js';
import type { MemoryPort } from '@/surface/model/memory-port.js';

const record = {
  id: 'one',
  revision: 1,
  scope: 'user' as const,
  recall: 'relevant' as const,
  text: '事实',
  tags: [],
  source: 'user' as const,
  createdAt: 1,
  updatedAt: 1,
};
const snapshot: MemorySnapshot = {
  user: [record],
  workspace: [],
  recordProblems: [],
  proposals: [],
  proposalProblems: [],
  proposalFormationEnabled: false,
  proposalFormationBlockedReason: null,
};
function portOf() {
  return {
    load: vi.fn(async () => snapshot),
    create: vi.fn(async () => record),
    update: vi.fn(async () => record),
    remove: vi.fn(async () => undefined),
    history: vi.fn(async () => ({ revisions: [], problems: [] })),
    review: vi.fn<MemoryPort['review']>(async () => undefined),
    setProposalFormation: vi.fn<MemoryPort['setProposalFormation']>(async () => undefined),
  } satisfies MemoryPort;
}
afterEach(cleanup);

describe('记忆设置的失败恢复', () => {
  it('删除建议展示对应作用域的目标内容，确认后提交原目标建议', async () => {
    const port = portOf();
    let finish!: () => void;
    port.review.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const target = { ...record, scope: 'workspace' as const, text: '此项目使用独立配置' };
    port.load.mockResolvedValue({
      ...snapshot,
      workspace: [target],
      proposals: [
        {
          id: 'candidate',
          operation: 'remove',
          reason: '已不适用',
          status: 'pending',
          target: { id: target.id, scope: target.scope, expectedRevision: target.revision },
        },
      ],
    });
    render(
      <ConfigProvider button={{ autoInsertSpace: false }}>
        <MemoryCenter port={port} />
      </ConfigProvider>,
    );
    const user = userEvent.setup();
    const apply = await screen.findByRole('button', { name: '应用' });
    expect(document.querySelector('[data-memory-proposal="candidate"]')?.textContent).toContain(
      target.text,
    );
    expect((apply as HTMLButtonElement).disabled).toBe(false);
    await user.click(apply);
    await waitFor(() => expect(port.review).toHaveBeenCalledWith('candidate', 'accept'));
    expect((apply as HTMLButtonElement).disabled).toBe(true);
    finish();
    await waitFor(() => expect((apply as HTMLButtonElement).disabled).toBe(false));
  });

  it.each([
    ['missing', 'accept'],
    ['changed', 'accept'],
    ['missing', 'reject'],
  ] as const)('目标 %s 时仍可提交 %s，由控制层确认结果', async (state, decision) => {
    const port = portOf();
    port.load.mockResolvedValue({
      ...snapshot,
      workspace: state === 'missing' ? [] : [{ ...record, scope: 'workspace', revision: 2 }],
      proposals: [
        {
          id: 'candidate',
          operation: 'remove',
          reason: '已不适用',
          status: 'pending',
          target: { id: record.id, scope: 'workspace', expectedRevision: 1 },
        },
      ],
    });
    render(
      <ConfigProvider button={{ autoInsertSpace: false }}>
        <MemoryCenter port={port} />
      </ConfigProvider>,
    );
    const user = userEvent.setup();
    const apply = await screen.findByRole('button', { name: '应用' });
    expect((apply as HTMLButtonElement).disabled).toBe(false);
    await user.click(decision === 'accept' ? apply : screen.getByRole('button', { name: '忽略' }));
    await waitFor(() => expect(port.review).toHaveBeenCalledWith('candidate', decision));
  });

  it.each(['create', 'update'] as const)('%s 保存失败保留草稿并允许原样重试', async (kind) => {
    const port = portOf();
    const operation = port[kind];
    operation.mockRejectedValueOnce(new Error('写入失败'));
    render(<MemoryCenter port={port} />);
    const user = userEvent.setup();
    await waitFor(() =>
      expect(document.querySelector('[data-memory-record="one"]')).not.toBeNull(),
    );
    await user.click(
      kind === 'create'
        ? document.querySelector('[data-memory-create="user"]')!
        : screen.getByRole('button', { name: '编辑记忆' }),
    );
    const text = document.querySelector('[data-memory-editor-text]') as HTMLTextAreaElement;
    const tags = document.querySelector('[data-memory-editor-tags]') as HTMLInputElement;
    await user.clear(text);
    await user.type(text, '保留的草稿');
    await user.type(tags, '项目,偏好');
    await user.click(document.querySelector('[data-memory-save]')!);
    await waitFor(() => expect(document.querySelector('[data-memory-save-error]')).not.toBeNull());
    expect(text.value).toBe('保留的草稿');
    expect(tags.value).toBe('项目,偏好');
    expect(document.querySelector('[data-memory-record="one"]')).not.toBeNull();
    await user.click(document.querySelector('[data-memory-save]')!);
    await waitFor(() => expect(document.querySelector('[data-memory-editor]')).toBeNull());
    expect(operation).toHaveBeenCalledTimes(2);
    expect(operation.mock.calls[0]).toEqual(operation.mock.calls[1]);
    expect(operation).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: '保留的草稿', tags: ['项目', '偏好'] }),
    );
  });
  it('编辑保存未完成时不能关闭、刷新或新建，完成后保留保存结果', async () => {
    const port = portOf();
    let finish!: (value: typeof record) => void;
    port.create.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(<MemoryCenter port={port} />);
    const user = userEvent.setup();
    await waitFor(() =>
      expect(document.querySelector('[data-memory-create="user"]')).not.toBeNull(),
    );
    await user.click(document.querySelector('[data-memory-create="user"]')!);
    await user.type(document.querySelector('[data-memory-editor-text]')!, '新事实');
    await user.click(document.querySelector('[data-memory-save]')!);
    await user.keyboard('{Escape}');
    expect(document.querySelector('[data-memory-editor]')).not.toBeNull();
    expect((document.querySelector('[data-memory-refresh]') as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(
      (document.querySelector('[data-memory-create="user"]') as HTMLButtonElement).disabled,
    ).toBe(true);
    await user.click(document.querySelector('[data-memory-refresh]')!);
    expect(port.load).toHaveBeenCalledTimes(1);
    finish({ ...record, id: 'saved' });
    await waitFor(() =>
      expect(document.querySelector('[data-memory-record="saved"]')).not.toBeNull(),
    );
    expect(document.querySelector('[data-memory-editor]')).toBeNull();
  });
  it('刷新保留已读取的记忆，并在读取完成后才允许修改', async () => {
    const port = portOf();
    let finish!: (value: MemorySnapshot) => void;
    port.load.mockResolvedValueOnce(snapshot).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(<MemoryCenter port={port} />);
    const user = userEvent.setup();
    const row = await waitFor(() => {
      const found = document.querySelector('[data-memory-record="one"]');
      expect(found).not.toBeNull();
      return found!;
    });
    const toggle = row.querySelector('button[role="switch"]') as HTMLButtonElement;
    await user.click(document.querySelector('[data-memory-refresh]')!);
    expect(port.load).toHaveBeenCalledTimes(2);
    await user.click(toggle);
    expect(port.update).not.toHaveBeenCalled();
    expect(row.isConnected).toBe(true);

    await act(async () => finish({ ...snapshot, user: [{ ...record, revision: 2 }] }));
    await user.click(toggle);
    expect(port.update).toHaveBeenCalledWith(
      expect.objectContaining({ revision: 2, recall: 'always' }),
    );
  });

  it('缺少整理模型时不能启用；刷新补齐配置后才能提交', async () => {
    const port = portOf();
    port.load.mockResolvedValueOnce({ ...snapshot, proposalFormationBlockedReason: '缺少模型' });
    render(
      <ConfigProvider locale={zhCN} button={{ autoInsertSpace: false }}>
        <MemoryCenter port={port} />
      </ConfigProvider>,
    );
    const toggle = await waitFor(() => {
      const node = document.querySelector('[data-memory-proposal-formation]') as HTMLButtonElement;
      expect(node).not.toBeNull();
      return node;
    });
    expect(toggle.disabled).toBe(true);
    const user = userEvent.setup();
    await user.click(document.querySelector('[data-memory-refresh]')!);
    await waitFor(() =>
      expect(
        (document.querySelector('[data-memory-proposal-formation]') as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    await user.click(document.querySelector('[data-memory-proposal-formation]')!);
    await waitFor(() => expect(port.setProposalFormation).toHaveBeenCalledWith(true));
  });
  it('开关请求失败保留原状态和记录，显示反馈后允许重试', async () => {
    const port = portOf();
    port.setProposalFormation.mockRejectedValueOnce(new Error('连接中断'));
    render(
      <ConfigProvider locale={zhCN} button={{ autoInsertSpace: false }}>
        <MemoryCenter port={port} />
      </ConfigProvider>,
    );
    await waitFor(() =>
      expect(document.querySelector('[data-memory-record="one"]')).not.toBeNull(),
    );
    const user = userEvent.setup();
    await user.click(document.querySelector('[data-memory-proposal-formation]')!);
    await waitFor(() =>
      expect(document.querySelector('[data-memory-operation-error]')).not.toBeNull(),
    );
    expect(
      document.querySelector('[data-memory-proposal-formation]')?.getAttribute('aria-checked'),
    ).toBe('false');
    expect(document.querySelector('[data-memory-record="one"]')).not.toBeNull();
    await user.click(document.querySelector('[data-memory-proposal-formation]')!);
    await waitFor(() =>
      expect(
        document.querySelector('[data-memory-proposal-formation]')?.getAttribute('aria-checked'),
      ).toBe('true'),
    );
    expect(port.setProposalFormation.mock.calls).toEqual([[true], [true]]);
    expect(document.querySelector('[data-memory-operation-error]')).toBeNull();
  });
  it.each(['toggle', 'history', 'remove', 'review'] as const)(
    '%s 请求失败后保留数据并可重试',
    async (kind) => {
      const port = portOf();
      const proposal = {
        id: 'candidate',
        operation: 'add' as const,
        reason: '长期偏好',
        status: 'pending' as const,
      };
      port.load.mockResolvedValue({ ...snapshot, proposals: [proposal] });
      const operation = {
        toggle: port.update,
        history: port.history,
        remove: port.remove,
        review: port.review,
      }[kind];
      operation.mockRejectedValueOnce(new Error('请求失败'));
      render(
        <ConfigProvider locale={zhCN} button={{ autoInsertSpace: false }}>
          <MemoryCenter port={port} />
        </ConfigProvider>,
      );
      await waitFor(() =>
        expect(document.querySelector('[data-memory-record="one"]')).not.toBeNull(),
      );
      const user = userEvent.setup();
      const click = async () => {
        if (kind === 'toggle') {
          await user.click(document.querySelector('[data-memory-always="one"]')!);
        }
        if (kind === 'history') {
          await user.click(screen.getByRole('button', { name: '查看历史记录' }));
        }
        if (kind === 'review') {
          await user.click(screen.getByRole('button', { name: '应用' }));
        }
        if (kind === 'remove') {
          await user.click(screen.getByRole('button', { name: '删除记忆' }));
          await user.click(await screen.findByRole('button', { name: '删除' }));
        }
      };
      await click();
      await waitFor(() =>
        expect(document.querySelector('[data-memory-operation-error]')).not.toBeNull(),
      );
      expect(document.querySelector('[data-memory-record="one"]')).not.toBeNull();
      expect(
        document.querySelector('[data-memory-always="one"]')?.getAttribute('aria-checked'),
      ).toBe('false');
      expect(document.querySelector('[data-memory-proposal="candidate"]')).not.toBeNull();
      await click();
      await waitFor(() => expect(operation).toHaveBeenCalledTimes(2));
      await waitFor(() =>
        expect(document.querySelector('[data-memory-operation-error]')).toBeNull(),
      );
    },
  );

  it('请求在途阻止重复提交，失败释放后允许再次提交', async () => {
    const port = portOf();
    let reject!: (error: Error) => void;
    port.setProposalFormation.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, fail) => {
          reject = fail;
        }),
    );
    render(
      <ConfigProvider locale={zhCN} button={{ autoInsertSpace: false }}>
        <MemoryCenter port={port} />
      </ConfigProvider>,
    );
    await waitFor(() =>
      expect(document.querySelector('[data-memory-proposal-formation]')).not.toBeNull(),
    );
    const user = userEvent.setup();
    await user.dblClick(document.querySelector('[data-memory-proposal-formation]')!);
    expect(port.setProposalFormation).toHaveBeenCalledTimes(1);
    expect(
      (document.querySelector('[data-memory-proposal-formation]') as HTMLButtonElement).disabled,
    ).toBe(true);
    reject(new Error('中断'));
    await waitFor(() =>
      expect(
        (document.querySelector('[data-memory-proposal-formation]') as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    await user.click(document.querySelector('[data-memory-proposal-formation]')!);
    await waitFor(() =>
      expect(
        document.querySelector('[data-memory-proposal-formation]')?.getAttribute('aria-checked'),
      ).toBe('true'),
    );
  });

  it('审核成功但刷新失败时移除已审核候选，刷新不会重复审核', async () => {
    const port = portOf();
    port.load
      .mockResolvedValueOnce({
        ...snapshot,
        proposals: [{ id: 'candidate', operation: 'add', reason: '长期偏好', status: 'pending' }],
      })
      .mockRejectedValueOnce(new Error('读取中断'));
    render(
      <ConfigProvider locale={zhCN} button={{ autoInsertSpace: false }}>
        <MemoryCenter port={port} />
      </ConfigProvider>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: '应用' }));
    await waitFor(() =>
      expect(document.querySelector('[data-memory-operation-warning]')).not.toBeNull(),
    );
    expect(document.querySelector('[data-memory-operation-error]')).toBeNull();
    expect(document.querySelector('[data-memory-proposal="candidate"]')).toBeNull();
    await user.click(document.querySelector('[data-memory-refresh]')!);
    await waitFor(() =>
      expect(document.querySelector('[data-memory-operation-warning]')).toBeNull(),
    );
    expect(port.review.mock.calls).toEqual([['candidate', 'accept']]);
  });
});
