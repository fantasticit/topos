/**
 * **侧栏里「打开本地文件夹」这条路，也得把挑中的路径交到底。**
 *
 * 换工作区那个下拉里有两条建法：输一个名字，或者挑一个已有目录。后者与引导页那一步
 * （`onboarding-workspace-pick.test.tsx`）是**同一件事的两个入口**，而此前只有引导
 * 那条有用例——这一条一个字都没测过，于是它把路径丢掉的时候没有任何一处会红。
 *
 * 丢掉的后果是静默的：id 照样建得出来，工作区照样能用，只是落点退回
 * `~/topos/<id>`。用户在 Windows 上挑了 D 盘一个文件夹，产物却写进
 * `C:\Users\<他>\topos\<id>`，而整条链上没有一句报错。
 *
 * 判据落在**交给上游的那两个值**上：id 回答"叫什么"（core 的 `assertSafePathSegment`
 * 只收单段），root 回答"在哪儿"。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ComposerWorkspace } from '@/features/conversation/ui/composer/ComposerWorkspace.js';

let picked: string | undefined;

beforeEach(() => {
  picked = undefined;
  // 壳注入的那个钩子（`pick-folder.ts` 的第一层）：桌面端真实走的是它。
  window.__TOPOS_PICK_FOLDER = async () => picked;
});

afterEach(() => {
  cleanup();
  delete window.__TOPOS_PICK_FOLDER;
});

function open(onCreate: (workspaceId: string, root?: string) => void) {
  return render(
    <ComposerWorkspace
      workspaceId="w1"
      workspaces={[{ id: 'w1', name: 'w1' }]}
      onSelect={() => undefined}
      onCreate={onCreate}
    />,
  );
}

async function clickPickFolder(view: ReturnType<typeof render>): Promise<void> {
  const user = userEvent.setup();
  await user.click(view.container.querySelector('[data-workspace-pick]') as Element);
  await waitFor(() => {
    if (document.querySelector('[data-workspace-open-folder]') === null) {
      throw new Error('下拉还没展开');
    }
  });
  await user.click(document.querySelector('[data-workspace-open-folder]') as Element);
}

describe('侧栏里打开本地文件夹', () => {
  it('把挑中的整条路径一起交出去，不只是最后一段', async () => {
    const created: { id: string; root?: string | undefined }[] = [];
    picked = 'D:\\projects\\myproject';
    const view = open((id, root) => created.push({ id, root }));

    await clickPickFolder(view);

    await waitFor(() => {
      expect(created).toEqual([{ id: 'myproject', root: 'D:\\projects\\myproject' }]);
    });
  });

  /** 取消不是失败：不建工作区，也不往上交任何东西。 */
  it('取消时什么都不交', async () => {
    const created: string[] = [];
    picked = undefined;
    const view = open((id) => created.push(id));

    await clickPickFolder(view);

    expect(created).toEqual([]);
  });

  /**
   * 挑到文件系统根之类、推不出合法单段 id 的，**不往下交**：core 的
   * `assertSafePathSegment` 会当场拒，而那次拒绝发生在宿主那一侧，
   * 用户看到的是一次没有解释的失败。
   */
  it('推不出合法 id 时不往下交', async () => {
    const created: string[] = [];
    picked = '/';
    const view = open((id) => created.push(id));

    await clickPickFolder(view);

    expect(created).toEqual([]);
  });
});
