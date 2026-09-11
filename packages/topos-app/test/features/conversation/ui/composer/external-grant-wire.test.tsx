/**
 * **Wire：@ 一位外部 Agent 之后，那条授权行真的挂在输入框那一坞上。**
 *
 * 组件本身的用例在 `external-grant-row.test.tsx`，那份用例直接渲染组件——它证明不了
 * 「输入框那边真的用上了它」。本仓吃过这个亏（`orphanJobsOf` 有实现、有用例、有导出，
 * 全仓零调用者），因此接线单独钉一条。
 *
 * 顺带钉住这次重做**没有动默认边界**：一位没做过任何配置的用户 @ 一位外部 Agent，
 * 屏幕上说的仍然是最宽那一档、零个额外目录——与运行时不给 `access` 时的实际行为同一档。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ComposerDock } from '@/features/conversation/ui/composer/ComposerDock.js';

afterEach(cleanup);

function dock(draft: string) {
  return render(
    <ComposerDock
      thinking={{ value: undefined, onChange: vi.fn() }}
      state={{
        workspaceId: 'workspace',
        currentSessionId: 'parent',
        sandboxMode: 'read-only',
        pendingSkill: '',
        pendingPrompt: draft,
        composerSendShortcut: 'enter',
        appShortcuts: { stopGeneration: 'Escape' },
      }}
      dispatch={vi.fn()}
      placement="transcript"
      workspaces={[{ id: 'workspace', name: 'custw' }]}
      library={[]}
      models={[]}
      currentModelId={null}
      current={undefined}
      lastError=""
      onSend={vi.fn()}
      onStop={vi.fn()}
      onAnswer={vi.fn()}
      onSelectModel={vi.fn()}
      onSelectWorkspace={vi.fn()}
      onCreateWorkspace={vi.fn()}
      recipients={{
        status: 'ready',
        options: [{ id: 'claude', label: 'Claude Code' }],
        project: '/Users/topos/projects/custw',
        onProjectChange: vi.fn(),
        onOpen: vi.fn(),
        onConfigure: vi.fn(),
      }}
    />,
  );
}

it('@ 一位外部 Agent 后，授权行就在输入框那一坞里，且档位是默认那一档', async () => {
  dock('@agent{claude|Claude Code} 整理重试逻辑');

  const row = await waitFor(() => {
    const found = document.querySelector('[data-composer-dock] [data-external-grant]');
    expect(found).not.toBeNull();
    return found as HTMLElement;
  });

  expect(row.getAttribute('data-external-grant-level')).toBe('full');
  expect(row.getAttribute('data-external-grant-extra-dirs')).toBe('0');
});

/**
 * 没有 @ 任何人时这一行不该在场——一条指向空的授权说明，说的是一次不会发生的授权。
 * 这条同时守住"页脚那一排在常规输入下仍然是工作区 + 权限两格"。
 */
it('没有指定外部 Agent 时不摆这一行，页脚仍是常驻的两格', () => {
  const view = dock('整理重试逻辑');

  expect(document.querySelector('[data-external-grant]')).toBeNull();
  expect(view.container.querySelector('[data-composer-footer]')?.children.length).toBe(2);
});
