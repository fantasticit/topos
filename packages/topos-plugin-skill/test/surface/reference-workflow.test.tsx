// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SkillReferenceDialog } from '@/surface/SkillReferenceDialog.js';
import type { LibraryCall, LibraryItem } from '@/surface/library-client.js';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';

afterEach(cleanup);
const computed = window.getComputedStyle.bind(window);
window.getComputedStyle = (element) => computed(element);
const item: LibraryItem = {
  name: 'guide',
  displayName: '方法',
  resource: { kind: 'catalog', sourceId: 'source', entryId: 'entry', digest: 'digest' },
};
function view(call: LibraryCall, onClose = vi.fn(), onAdded = vi.fn()) {
  return render(
    <SurfaceConfigProvider scheme="light" button={{ autoInsertSpace: false }}>
      <SkillReferenceDialog
        item={item}
        workspaceId="w1"
        call={call}
        onClose={onClose}
        onAdded={onAdded}
      />
    </SurfaceConfigProvider>,
  );
}
it('添加携带当前目标的真实修订，不触发副本安装或执行任务', async () => {
  let added = false;
  const mock = vi.fn(async (method: string) => {
    if (method === 'skill.reference.targets') {
      return { targets: [{ definitionId: 'a1', displayName: '研究员', writable: true }] };
    }
    if (method === 'skill.reference.add') {
      added = true;
    }
    return {
      revision: 7,
      references: added
        ? [
            {
              providerId: '@topos/plugin-skill',
              referenceId: 'ref1',
              sourceId: 'source',
              digest: 'digest',
            },
          ]
        : [],
    };
  });
  const closed = vi.fn();
  const linked = vi.fn();
  view(mock as LibraryCall, closed, linked);
  await waitFor(() =>
    expect((screen.getByRole('button', { name: '添加引用' }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: '添加引用' }));
  await waitFor(() => expect(closed).toHaveBeenCalledOnce());
  expect(linked).toHaveBeenCalledWith({
    definitionId: 'a1',
    displayName: '研究员',
    revision: 7,
    referenceId: 'ref1',
  });
  expect(mock).toHaveBeenCalledWith('skill.reference.add', {
    workspaceId: 'w1',
    definitionId: 'a1',
    expectedRevision: 7,
    resource: item.resource,
  });
  expect(mock.mock.calls.every(([method]) => method.startsWith('skill.reference.'))).toBe(true);
});
it('已添加状态来自当前目标的引用，撤销只移除这条引用并使用当前修订', async () => {
  const mock = vi.fn(async (method: string) => {
    if (method === 'skill.reference.targets') {
      return { targets: [{ definitionId: 'a1', displayName: '研究员', writable: true }] };
    }
    if (method === 'skill.reference.remove') {
      return { document: { revision: 9, references: [] } };
    }
    return {
      revision: 8,
      references: [
        {
          providerId: '@topos/plugin-skill',
          referenceId: 'ref1',
          sourceId: 'source',
          digest: 'digest',
        },
      ],
    };
  });
  view(mock as LibraryCall);
  fireEvent.click(await screen.findByRole('button', { name: '撤销引用' }));
  await waitFor(() =>
    expect(mock).toHaveBeenCalledWith('skill.reference.remove', {
      workspaceId: 'w1',
      definitionId: 'a1',
      expectedRevision: 8,
      referenceId: 'ref1',
    }),
  );
  await waitFor(() =>
    expect((screen.getByRole('button', { name: '添加引用' }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
});
it('缺席时不生成目标，添加按钮保持禁用', async () => {
  const mock = vi.fn(async () => {
    throw new Error('unavailable');
  });
  view(mock as LibraryCall);
  await screen.findByRole('alert');
  expect(screen.queryByRole('combobox')).toBeNull();
  expect((screen.getByRole('button', { name: '添加引用' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});
