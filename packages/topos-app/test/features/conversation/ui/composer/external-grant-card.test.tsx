/**
 * **授权条是输入框那张卡的最后一段，不是叠在卡下面的第二张卡。**
 *
 * 摆成卡的兄弟节点时是两张卡叠在一起：卡有完整一圈描边与四角圆，而授权条**没有左右
 * 描边、上两角是直角**——卡的弧线内侧露出它的方角，卡那圈描边到它这里断掉。那一幕拍在
 * `openspec/changes/topos-external-grant-radius/assets/before-light.png`。
 *
 * **这里只钉结构**：它在不在卡里。圆角与描边是表现层，机检拦着（`no-presentation-assertion`），
 * jsdom 也没有布局量不了。
 *
 * **如实说：结构守不住全部。** 「它在卡里」与「它铺满卡的边界」是两件独立的事——把那行
 * 负外边距删掉，这里一条都不会红，而屏幕上米色条会缩成卡中间一块四角全圆的小方块
 *（比改动前更难看）。铺满那一半由 `assets/shoot-composer.mjs` 的几何自检守：它在真浏览器里
 * 量左右下三边与卡的边框内沿是否对齐。那道自检不在任何门禁上（本仓没有 CI），
 * 记在 `tasks.md` 的已知口子里。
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

/**
 * 卡还是一张卡：授权条是它的**最后一个孩子**，不是跑到卡外面去的兄弟。
 *
 * 「没有外部收件人时不摆这一行」由 `external-grant-wire.test.tsx` 守着，不在这里重复。
 */
it('授权条是卡的孩子，不是卡的兄弟', async () => {
  dock('@agent{claude|Claude Code} 整理重试逻辑');

  const row = await waitFor(() => {
    const found = document.querySelector('[data-external-grant="true"]');
    expect(found).not.toBeNull();
    return found as HTMLElement;
  });
  const card = document.querySelector('[data-composer-body="true"]');

  expect(row.parentElement).toBe(card);
});
