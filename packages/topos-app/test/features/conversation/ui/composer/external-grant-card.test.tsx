/**
 * **授权条是输入框那张卡的最后一段，不是叠在卡下面的第二张卡。**
 *
 * 摆成卡的兄弟节点时，白卡四角全圆、授权条顶边平直，接缝处两条边界互相咬——白卡的
 * 下两个圆角悬在它上方，而它左右还另有一条描边。那一幕拍在
 * `openspec/changes/topos-external-grant-radius/assets/before-light.png`。
 *
 * 圆角与描边本身不在这里断言（那是表现层，机检也拦着）。**这里钉的是结构**：
 * 它在不在卡里。边界只剩一条、圆角只剩一处，是这条结构的必然结果；而一旦有人把它挪回
 * 卡外面，屏幕上那道缺口会原样回来——这条用例是唯一会当场翻红的东西。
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

it('授权条挂在输入框那张卡里面', async () => {
  dock('@agent{claude|Claude Code} 整理重试逻辑');

  await waitFor(() => {
    expect(document.querySelector('[data-external-grant="true"]')).not.toBeNull();
  });
  expect(
    document.querySelector('[data-composer-body="true"] [data-external-grant="true"]'),
  ).not.toBeNull();
});

/** 卡还是一张卡：授权条不该跑到卡外面去，成为它的兄弟。 */
it('授权条不是卡的兄弟节点', async () => {
  dock('@agent{claude|Claude Code} 整理重试逻辑');

  const row = await waitFor(() => {
    const found = document.querySelector('[data-external-grant="true"]');
    expect(found).not.toBeNull();
    return found as HTMLElement;
  });
  const card = document.querySelector('[data-composer-body="true"]');

  expect(row.parentElement).toBe(card);
});

it('没有外部收件人时，卡里没有这一条', async () => {
  dock('整理重试逻辑');

  await waitFor(() => {
    expect(document.querySelector('[data-composer-body="true"]')).not.toBeNull();
  });
  expect(document.querySelector('[data-external-grant="true"]')).toBeNull();
});
